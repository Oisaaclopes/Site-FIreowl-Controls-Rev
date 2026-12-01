-- 0125_hour_bank_entries
-- Gestão de Horas e Dias: lançamentos MANUAIS do banco de horas/dias, feitos
-- pela gestão (ADMINISTRATIVO/GESTOR — can_manage_time_clock, 0113).
--
-- O saldo automático continua vindo da folha (batidas × previsto). Estes
-- lançamentos complementam, com data e justificativa:
--   HORA_EXTRA        (horas, crédito)  horas trabalhadas fora do registro
--   FOLGA_TRABALHADA  (dias, crédito)   dia trabalhado em folga (as horas do
--                                       dia saem do banco de horas: viram dia)
--   JUSTIFICADA       (horas|dias)      abona o previsto da data (sem débito)
--   COMPENSACAO       (horas|dias)      folga/saída compensada com o banco:
--                                       abona o previsto da data e debita o banco
--   DESCONTO          (horas|dias, crédito)  débito descontado em folha (quita)
--   PAGAMENTO         (horas|dias, débito)   crédito pago em folha (quita)
--   AJUSTE            (horas|dias, ±)   ajuste manual
-- Nada é apagado: lançamento errado é ANULADO (com motivo, quem e quando).
--
-- Colaborador LÊ os próprios lançamentos (extrato); só a gestão grava.
-- Aditiva, idempotente. Requer 0113, 0124 (absence_profile_name).

begin;

create table if not exists public.hour_bank_entries (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  employee_name   text,
  unit            text not null check (unit in ('HORAS', 'DIAS')),
  kind            text not null check (kind in (
                    'HORA_EXTRA', 'FOLGA_TRABALHADA', 'JUSTIFICADA', 'COMPENSACAO',
                    'DESCONTO', 'PAGAMENTO', 'AJUSTE')),
  direction       text not null check (direction in ('CREDITO', 'DEBITO', 'NEUTRO')),
  ref_date        date not null,
  minutes         integer check (minutes is null or minutes between 1 and 100000),
  days            numeric(6, 2) check (days is null or (days > 0 and days <= 366)),
  reason          text not null check (char_length(btrim(reason)) between 3 and 2000),
  status          text not null default 'ATIVO' check (status in ('ATIVO', 'ANULADO')),
  void_reason     text,
  voided_by       uuid,
  voided_by_name  text,
  voided_at       timestamptz,
  created_by      uuid default auth.uid(),
  created_by_name text,
  created_at      timestamptz not null default now(),
  constraint hbe_amount check ((unit = 'HORAS' and minutes is not null and days is null)
                            or (unit = 'DIAS' and days is not null and minutes is null)),
  constraint hbe_kind_unit check (
    (kind = 'HORA_EXTRA' and unit = 'HORAS') or (kind = 'FOLGA_TRABALHADA' and unit = 'DIAS')
    or kind in ('JUSTIFICADA', 'COMPENSACAO', 'DESCONTO', 'PAGAMENTO', 'AJUSTE'))
);

create index if not exists hbe_user_date_idx on public.hour_bank_entries (user_id, ref_date);

alter table public.hour_bank_entries enable row level security;
grant select, insert on public.hour_bank_entries to authenticated;

drop policy if exists "hbe select" on public.hour_bank_entries;
create policy "hbe select" on public.hour_bank_entries for select to authenticated
  using (user_id = auth.uid() or public.can_manage_time_clock());

drop policy if exists "hbe insert" on public.hour_bank_entries;
create policy "hbe insert" on public.hour_bank_entries for insert to authenticated
  with check (public.can_manage_time_clock());

-- Direção é regra do tipo (o cliente só escolhe no AJUSTE); autoria do banco.
create or replace function public.hour_bank_entries_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_manage_time_clock() then
    raise exception 'Só a gestão registra lançamentos no banco de horas.' using errcode = '42501';
  end if;
  new.direction := case new.kind
    when 'HORA_EXTRA' then 'CREDITO'
    when 'FOLGA_TRABALHADA' then 'CREDITO'
    when 'DESCONTO' then 'CREDITO'
    when 'COMPENSACAO' then 'DEBITO'
    when 'PAGAMENTO' then 'DEBITO'
    when 'JUSTIFICADA' then 'NEUTRO'
    else new.direction end;
  if new.kind = 'AJUSTE' and new.direction not in ('CREDITO', 'DEBITO') then
    raise exception 'Ajuste precisa ser crédito ou débito.' using errcode = '22023';
  end if;
  new.status := 'ATIVO';
  new.void_reason := null; new.voided_by := null; new.voided_by_name := null; new.voided_at := null;
  new.reason := btrim(new.reason);
  new.employee_name := coalesce(nullif(public.absence_profile_name(new.user_id), ''), new.employee_name);
  new.created_by := auth.uid();
  new.created_by_name := public.absence_profile_name(auth.uid());
  new.created_at := now();
  return new;
end $$;

drop trigger if exists hour_bank_entries_before_insert on public.hour_bank_entries;
create trigger hour_bank_entries_before_insert before insert on public.hour_bank_entries
  for each row execute function public.hour_bank_entries_before_insert();

-- Anulação auditada (único "update" possível).
create or replace function public.hour_bank_entry_void(p_id uuid, p_reason text) returns public.hour_bank_entries
language plpgsql security definer set search_path = public as $$
declare v_row public.hour_bank_entries%rowtype;
begin
  if not public.can_manage_time_clock() then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Informe o motivo da anulação.' using errcode = '22023';
  end if;
  update public.hour_bank_entries set
    status = 'ANULADO', void_reason = btrim(p_reason), voided_by = auth.uid(),
    voided_by_name = public.absence_profile_name(auth.uid()), voided_at = now()
  where id = p_id and status = 'ATIVO'
  returning * into v_row;
  if not found then raise exception 'Lançamento inexistente ou já anulado.' using errcode = '22023'; end if;
  return v_row;
end $$;

revoke all on function public.hour_bank_entry_void(uuid, text) from public, anon;
grant execute on function public.hour_bank_entry_void(uuid, text) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'hour_bank_entries') then
    alter publication supabase_realtime add table public.hour_bank_entries;
  end if;
end $$;

commit;
