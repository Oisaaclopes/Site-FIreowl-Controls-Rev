-- 0124_absences
-- Controle de Faltas, Atestados e Justificativas (ocorrências de ausência).
--
-- Fluxo:
--   * Colaborador registra a ocorrência DELE (status sempre PENDENTE — o
--     gatilho força, o cliente não decide) e anexa comprovantes.
--   * ADMINISTRATIVO/GESTOR (can_manage_time_clock, 0113) aprovam ou reprovam
--     (RPC absence_review), classificando como JUSTIFICADA, INJUSTIFICADA ou
--     ABONADA, com observação; também lançam ocorrências diretamente.
--   * Só APROVADAS entram na folha de ponto (camada do app, lib/absences.ts).
--   * Nada é apagado: cancelamento é status; todo evento fica em absence_events.
--
-- Segurança: colaborador vê/registra só as próprias; gestão vê tudo. Não há
-- UPDATE/DELETE direto — mudanças só pelas RPCs (security definer, checadas).
-- Anexos em bucket PRIVADO dedicado (absence-docs), pasta = user_id do dono.
--
-- Aditiva, idempotente. Requer 0005 (auth_role), 0113 (can_manage_time_clock).
-- 0119/0120 reservadas.

begin;

-- ---------------------------------------------------------------------------
-- 1) Ocorrências
-- ---------------------------------------------------------------------------
create table if not exists public.absences (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  employee_name    text,
  kind             text not null check (kind in (
                     'FALTA_JUSTIFICADA', 'FALTA_INJUSTIFICADA', 'ATESTADO_MEDICO',
                     'ATRASO', 'SAIDA_ANTECIPADA', 'AUSENCIA_PARCIAL')),
  start_date       date not null,
  end_date         date not null,
  period_kind      text not null default 'DIA_INTEIRO' check (period_kind in ('DIA_INTEIRO', 'PARCIAL')),
  start_time       time,
  end_time         time,
  minutes          integer check (minutes is null or minutes between 1 and 1440),
  reason           text not null check (char_length(btrim(reason)) between 3 and 2000),
  status           text not null default 'PENDENTE'
                   check (status in ('PENDENTE', 'APROVADA', 'REPROVADA', 'CANCELADA')),
  classification   text check (classification in ('JUSTIFICADA', 'INJUSTIFICADA', 'ABONADA')),
  admin_note       text,
  origin           text not null default 'COLABORADOR' check (origin in ('COLABORADOR', 'ADMINISTRATIVO')),
  created_by       uuid default auth.uid(),
  created_by_name  text,
  reviewed_by      uuid,
  reviewed_by_name text,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint absences_range check (end_date >= start_date and end_date - start_date <= 366),
  -- Atraso / saída antecipada / ausência parcial são sempre parciais (um dia).
  constraint absences_partial_kind check (
    kind not in ('ATRASO', 'SAIDA_ANTECIPADA', 'AUSENCIA_PARCIAL') or period_kind = 'PARCIAL'),
  constraint absences_partial_shape check (
    period_kind = 'DIA_INTEIRO'
    or (start_date = end_date
        and (minutes is not null or (start_time is not null and end_time is not null and end_time > start_time)))),
  constraint absences_approved_class check (status <> 'APROVADA' or classification is not null)
);

create index if not exists absences_user_date_idx on public.absences (user_id, start_date);
create index if not exists absences_status_idx on public.absences (status, created_at desc);

alter table public.absences enable row level security;
grant select, insert on public.absences to authenticated;

drop policy if exists "absences select" on public.absences;
create policy "absences select" on public.absences for select to authenticated
  using (user_id = auth.uid() or public.can_manage_time_clock());

drop policy if exists "absences insert" on public.absences;
create policy "absences insert" on public.absences for insert to authenticated
  with check (user_id = auth.uid() or public.can_manage_time_clock());

-- Nome de apresentação de um perfil.
create or replace function public.absence_profile_name(p_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(p.name, ''), p.full_name, '') from public.profiles p where p.id = p_id;
$$;
revoke all on function public.absence_profile_name(uuid) from public, anon;

-- Normaliza a inserção: o colaborador NUNCA aprova a própria ocorrência.
create or replace function public.absences_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_manager boolean := public.can_manage_time_clock();
begin
  if new.user_id is null then new.user_id := v_actor; end if;
  if not v_manager then
    if new.user_id is distinct from v_actor then
      raise exception 'Você só pode registrar as suas próprias ocorrências.' using errcode = '42501';
    end if;
    new.status := 'PENDENTE';
    new.classification := null;
    new.admin_note := null;
    new.origin := 'COLABORADOR';
  else
    if new.status not in ('PENDENTE', 'APROVADA', 'REPROVADA') then new.status := 'PENDENTE'; end if;
    new.origin := case when new.user_id is distinct from v_actor or new.status <> 'PENDENTE'
                       then 'ADMINISTRATIVO' else 'COLABORADOR' end;
  end if;
  if new.status in ('APROVADA', 'REPROVADA') then
    new.reviewed_by := v_actor;
    new.reviewed_by_name := public.absence_profile_name(v_actor);
    new.reviewed_at := now();
  else
    new.reviewed_by := null; new.reviewed_by_name := null; new.reviewed_at := null;
  end if;
  if new.period_kind = 'DIA_INTEIRO' then
    new.start_time := null; new.end_time := null; new.minutes := null;
  elsif new.minutes is null and new.start_time is not null and new.end_time is not null then
    new.minutes := (extract(epoch from (new.end_time - new.start_time)) / 60)::int;
  end if;
  new.employee_name := coalesce(nullif(public.absence_profile_name(new.user_id), ''), new.employee_name);
  new.created_by := v_actor;
  new.created_by_name := public.absence_profile_name(v_actor);
  new.created_at := now();
  new.updated_at := now();
  new.reason := btrim(new.reason);
  return new;
end $$;

drop trigger if exists absences_before_insert on public.absences;
create trigger absences_before_insert before insert on public.absences
  for each row execute function public.absences_before_insert();

-- ---------------------------------------------------------------------------
-- 2) Histórico (auditoria) — gravado só por gatilho
-- ---------------------------------------------------------------------------
create table if not exists public.absence_events (
  id             uuid primary key default gen_random_uuid(),
  absence_id     uuid not null references public.absences(id) on delete cascade,
  action         text not null, -- CRIADA | APROVADA | REPROVADA | CANCELADA | REVISADA
  status         text not null,
  classification text,
  note           text,
  actor          uuid,
  actor_name     text,
  created_at     timestamptz not null default now()
);
create index if not exists absence_events_absence_idx on public.absence_events (absence_id, created_at);

alter table public.absence_events enable row level security;
grant select on public.absence_events to authenticated;

drop policy if exists "absence events select" on public.absence_events;
create policy "absence events select" on public.absence_events for select to authenticated
  using (exists (select 1 from public.absences a where a.id = absence_id
                 and (a.user_id = auth.uid() or public.can_manage_time_clock())));

create or replace function public.absences_log_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_action text;
begin
  if tg_op = 'INSERT' then
    v_action := case when new.status = 'PENDENTE' then 'CRIADA' else new.status end;
  elsif new.status is distinct from old.status then
    v_action := new.status;
  else
    v_action := 'REVISADA';
  end if;
  insert into public.absence_events (absence_id, action, status, classification, note, actor, actor_name)
  values (new.id, v_action, new.status, new.classification,
          case when tg_op = 'INSERT' and new.status = 'PENDENTE' then new.reason else new.admin_note end,
          auth.uid(), public.absence_profile_name(auth.uid()));
  return new;
end $$;

drop trigger if exists absences_log_event on public.absences;
create trigger absences_log_event after insert or update on public.absences
  for each row execute function public.absences_log_event();

-- ---------------------------------------------------------------------------
-- 3) Ações (RPC)
-- ---------------------------------------------------------------------------
-- Análise da gestão: aprova (com classificação) ou reprova (com observação).
-- Pode ser refeita (reclassificar/acrescentar observação); cancelada não.
create or replace function public.absence_review(
  p_id uuid, p_status text, p_classification text default null, p_note text default null
) returns public.absences
language plpgsql security definer set search_path = public as $$
declare v_row public.absences%rowtype;
begin
  if not public.can_manage_time_clock() then
    raise exception 'Sem permissão para analisar ocorrências.' using errcode = '42501';
  end if;
  if p_status not in ('APROVADA', 'REPROVADA') then
    raise exception 'Decisão inválida: %.', p_status using errcode = '22023';
  end if;
  if p_status = 'APROVADA' and coalesce(p_classification, '') not in ('JUSTIFICADA', 'INJUSTIFICADA', 'ABONADA') then
    raise exception 'Informe a classificação (justificada, injustificada ou abonada).' using errcode = '22023';
  end if;
  if p_status = 'REPROVADA' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Informe o motivo da reprovação.' using errcode = '22023';
  end if;
  select * into v_row from public.absences where id = p_id for update;
  if not found then raise exception 'Ocorrência inexistente.' using errcode = '22023'; end if;
  if v_row.status = 'CANCELADA' then
    raise exception 'Ocorrência cancelada não pode ser analisada.' using errcode = '22023';
  end if;
  update public.absences set
    status = p_status,
    classification = case when p_status = 'APROVADA' then p_classification else null end,
    admin_note = nullif(btrim(coalesce(p_note, '')), ''),
    reviewed_by = auth.uid(),
    reviewed_by_name = public.absence_profile_name(auth.uid()),
    reviewed_at = now(),
    updated_at = now()
  where id = p_id
  returning * into v_row;
  return v_row;
end $$;

-- Cancelamento: o dono enquanto PENDENTE; a gestão a qualquer momento.
create or replace function public.absence_cancel(p_id uuid, p_note text default null) returns public.absences
language plpgsql security definer set search_path = public as $$
declare v_row public.absences%rowtype;
begin
  select * into v_row from public.absences where id = p_id for update;
  if not found then raise exception 'Ocorrência inexistente.' using errcode = '22023'; end if;
  if v_row.status = 'CANCELADA' then return v_row; end if;
  if not public.can_manage_time_clock()
     and not (v_row.user_id = auth.uid() and v_row.status = 'PENDENTE') then
    raise exception 'Só é possível cancelar a própria ocorrência enquanto pendente.' using errcode = '42501';
  end if;
  update public.absences set
    status = 'CANCELADA',
    admin_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), admin_note),
    updated_at = now()
  where id = p_id
  returning * into v_row;
  return v_row;
end $$;

revoke all on function public.absence_review(uuid, text, text, text) from public, anon;
revoke all on function public.absence_cancel(uuid, text) from public, anon;
grant execute on function public.absence_review(uuid, text, text, text) to authenticated;
grant execute on function public.absence_cancel(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Anexos (metadados) + bucket privado
-- ---------------------------------------------------------------------------
create table if not exists public.absence_attachments (
  id           uuid primary key default gen_random_uuid(),
  absence_id   uuid not null references public.absences(id) on delete cascade,
  storage_path text not null unique,
  file_name    text not null,
  mime_type    text,
  size_bytes   bigint,
  uploaded_by  uuid default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists absence_attachments_absence_idx on public.absence_attachments (absence_id);

alter table public.absence_attachments enable row level security;
grant select, insert on public.absence_attachments to authenticated;

drop policy if exists "absence attachments select" on public.absence_attachments;
create policy "absence attachments select" on public.absence_attachments for select to authenticated
  using (exists (select 1 from public.absences a where a.id = absence_id
                 and (a.user_id = auth.uid() or public.can_manage_time_clock())));

-- Dono anexa enquanto PENDENTE; gestão anexa sempre. O caminho precisa estar
-- na pasta do dono da ocorrência: <user_id>/<absence_id>/arquivo.
drop policy if exists "absence attachments insert" on public.absence_attachments;
create policy "absence attachments insert" on public.absence_attachments for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.absences a
       where a.id = absence_id
         and split_part(storage_path, '/', 1) = a.user_id::text
         and split_part(storage_path, '/', 2) = a.id::text
         and (public.can_manage_time_clock() or (a.user_id = auth.uid() and a.status = 'PENDENTE'))
    ));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('absence-docs', 'absence-docs', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "absence docs select" on storage.objects;
create policy "absence docs select" on storage.objects for select to authenticated
  using (bucket_id = 'absence-docs'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.can_manage_time_clock()));

drop policy if exists "absence docs insert" on storage.objects;
create policy "absence docs insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'absence-docs'
              and ((storage.foldername(name))[1] = auth.uid()::text or public.can_manage_time_clock()));
-- Sem UPDATE/DELETE: comprovante enviado é evidência.

-- ---------------------------------------------------------------------------
-- 5) Realtime (RLS continua valendo)
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['absences', 'absence_attachments'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;
