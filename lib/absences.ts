// Controle de Faltas, Atestados e Justificativas (0124).
//
// Colaborador registra as PRÓPRIAS ocorrências (sempre "Pendente de aprovação"
// — o banco força); ADMINISTRATIVO/GESTOR aprovam/reprovam, classificam
// (justificada / injustificada / abonada), anotam e lançam direto.
// Só APROVADAS chegam à folha de ponto, via absenceEffectsByDate:
//   - JUSTIFICADA ou ABONADA → abono: o previsto do período deixa de ser
//     cobrado (dia inteiro = previsto zerado; parcial = previsto − minutos);
//   - INJUSTIFICADA → só identifica na folha (o previsto continua devido).

import { getSupabaseClient } from './supabaseClient';

export type AbsenceKind =
  | 'FALTA_JUSTIFICADA' | 'FALTA_INJUSTIFICADA' | 'ATESTADO_MEDICO'
  | 'ATRASO' | 'SAIDA_ANTECIPADA' | 'AUSENCIA_PARCIAL';
export type AbsenceStatus = 'PENDENTE' | 'APROVADA' | 'REPROVADA' | 'CANCELADA';
export type AbsenceClassification = 'JUSTIFICADA' | 'INJUSTIFICADA' | 'ABONADA';
export type AbsencePeriodKind = 'DIA_INTEIRO' | 'PARCIAL';

export const ABSENCE_KINDS: AbsenceKind[] = [
  'FALTA_JUSTIFICADA', 'FALTA_INJUSTIFICADA', 'ATESTADO_MEDICO', 'ATRASO', 'SAIDA_ANTECIPADA', 'AUSENCIA_PARCIAL',
];
export const ABSENCE_KIND_LABEL: Record<AbsenceKind, string> = {
  FALTA_JUSTIFICADA: 'Falta justificada',
  FALTA_INJUSTIFICADA: 'Falta injustificada',
  ATESTADO_MEDICO: 'Atestado médico',
  ATRASO: 'Atraso',
  SAIDA_ANTECIPADA: 'Saída antecipada',
  AUSENCIA_PARCIAL: 'Ausência parcial',
};
export const ABSENCE_STATUS_LABEL: Record<AbsenceStatus, string> = {
  PENDENTE: 'Pendente de aprovação',
  APROVADA: 'Aprovada',
  REPROVADA: 'Reprovada',
  CANCELADA: 'Cancelada',
};
export const ABSENCE_CLASS_LABEL: Record<AbsenceClassification, string> = {
  JUSTIFICADA: 'Justificada',
  INJUSTIFICADA: 'Injustificada',
  ABONADA: 'Abonada pela empresa',
};
/** Tipos que são sempre parciais (um dia, com horário ou quantidade de horas). */
export const PARTIAL_ONLY_KINDS: AbsenceKind[] = ['ATRASO', 'SAIDA_ANTECIPADA', 'AUSENCIA_PARCIAL'];
/** Classificação sugerida ao aprovar, a partir do tipo informado. */
export const SUGGESTED_CLASSIFICATION: Record<AbsenceKind, AbsenceClassification> = {
  FALTA_JUSTIFICADA: 'JUSTIFICADA',
  FALTA_INJUSTIFICADA: 'INJUSTIFICADA',
  ATESTADO_MEDICO: 'JUSTIFICADA',
  ATRASO: 'JUSTIFICADA',
  SAIDA_ANTECIPADA: 'JUSTIFICADA',
  AUSENCIA_PARCIAL: 'JUSTIFICADA',
};

export interface Absence {
  id: string;
  userId: string;
  employeeName: string;
  kind: AbsenceKind;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  periodKind: AbsencePeriodKind;
  startTime?: string; // HH:MM
  endTime?: string;
  minutes?: number;
  reason: string;
  status: AbsenceStatus;
  classification?: AbsenceClassification;
  adminNote?: string;
  origin: 'COLABORADOR' | 'ADMINISTRATIVO';
  createdByName?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  createdAt: string;
}

export interface AbsenceAttachment {
  id: string;
  absenceId: string;
  storagePath: string;
  fileName: string;
  mimeType?: string;
  sizeBytes?: number;
  createdAt: string;
}

export interface AbsenceEvent {
  id: string;
  action: string;
  status: AbsenceStatus;
  classification?: AbsenceClassification;
  note?: string;
  actorName?: string;
  createdAt: string;
}

const hm = (t?: string | null) => (t ? t.slice(0, 5) : undefined);

export function rowToAbsence(r: any): Absence {
  return {
    id: String(r.id),
    userId: r.user_id,
    employeeName: r.employee_name || '',
    kind: r.kind,
    startDate: r.start_date,
    endDate: r.end_date || r.start_date,
    periodKind: r.period_kind || 'DIA_INTEIRO',
    startTime: hm(r.start_time),
    endTime: hm(r.end_time),
    minutes: r.minutes ?? undefined,
    reason: r.reason || '',
    status: r.status,
    classification: r.classification ?? undefined,
    adminNote: r.admin_note ?? undefined,
    origin: r.origin || 'COLABORADOR',
    createdByName: r.created_by_name ?? undefined,
    reviewedByName: r.reviewed_by_name ?? undefined,
    reviewedAt: r.reviewed_at ?? undefined,
    createdAt: r.created_at,
  };
}

// ---------------------------------------------------------------------------
// Regras puras (testáveis)
// ---------------------------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

/** Datas YYYY-MM-DD de um intervalo (inclusivo). */
export function datesInRange(start: string, end: string): string[] {
  const out: string[] = [];
  const last = parseKey(end).getTime();
  for (let d = parseKey(start); d.getTime() <= last && out.length <= 400; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    out.push(keyOf(d));
  }
  return out;
}

export const fmtMinutes = (min: number): string => `${Math.floor(min / 60)}h${pad2(min % 60)}`;
export const brDate = (k: string) => k.split('-').reverse().join('/');

/** "20/11 a 22/11/2026" · "20/11/2026 · 08:00–08:45" · "20/11/2026 · 1h30". */
export function absencePeriodLabel(a: Pick<Absence, 'startDate' | 'endDate' | 'periodKind' | 'startTime' | 'endTime' | 'minutes'>): string {
  if (a.periodKind === 'PARCIAL') {
    const span = a.startTime && a.endTime ? `${a.startTime}–${a.endTime}` : a.minutes ? fmtMinutes(a.minutes) : '';
    return `${brDate(a.startDate)}${span ? ` · ${span}` : ''}`;
  }
  return a.startDate === a.endDate ? brDate(a.startDate) : `${brDate(a.startDate).slice(0, 5)} a ${brDate(a.endDate)}`;
}

/** Minutos de uma ocorrência parcial (horário informado ou quantidade). */
export function partialMinutes(a: Pick<Absence, 'minutes' | 'startTime' | 'endTime'>): number {
  if (a.minutes) return a.minutes;
  if (a.startTime && a.endTime) {
    const [h1, m1] = a.startTime.split(':').map(Number);
    const [h2, m2] = a.endTime.split(':').map(Number);
    return Math.max(0, h2 * 60 + m2 - (h1 * 60 + m1));
  }
  return 0;
}

export const absenceAbates = (c?: AbsenceClassification) => c === 'JUSTIFICADA' || c === 'ABONADA';

export interface AbsenceDayEffect {
  /** Textos para a coluna Ocorrência da folha. */
  labels: string[];
  /** Dia inteiro abonado → previsto zerado. */
  fullDay: boolean;
  /** Abono parcial em ms (somado). */
  abonoMs: number;
}

/** Efeito das ocorrências APROVADAS de UM funcionário, por data. */
export function absenceEffectsByDate(
  absences: Absence[], who: { userId?: string; name: string },
): Map<string, AbsenceDayEffect> {
  const map = new Map<string, AbsenceDayEffect>();
  const mine = absences.filter((a) => a.status === 'APROVADA'
    && (who.userId ? a.userId === who.userId : a.employeeName === who.name));
  for (const a of mine) {
    const cls = a.classification ? ABSENCE_CLASS_LABEL[a.classification].toLowerCase() : '';
    const partial = a.periodKind === 'PARCIAL';
    const min = partial ? partialMinutes(a) : 0;
    const label = `${ABSENCE_KIND_LABEL[a.kind]}${partial && min ? ` ${fmtMinutes(min)}` : ''}${cls ? ` (${cls})` : ''}`;
    const abates = absenceAbates(a.classification);
    for (const dk of datesInRange(a.startDate, partial ? a.startDate : a.endDate)) {
      const e = map.get(dk) || { labels: [], fullDay: false, abonoMs: 0 };
      e.labels.push(label);
      if (abates) {
        if (partial) e.abonoMs += min * 60000;
        else e.fullDay = true;
      }
      map.set(dk, e);
    }
  }
  return map;
}

/** Previsto do dia após o abono das ocorrências aprovadas. */
export const applyAbono = (expectedMs: number, effect?: AbsenceDayEffect): number =>
  !effect ? expectedMs : effect.fullDay ? 0 : Math.max(0, expectedMs - effect.abonoMs);

/** A ocorrência toca a competência YYYY-MM? */
export const absenceInMonth = (a: Pick<Absence, 'startDate' | 'endDate'>, month: string): boolean =>
  a.startDate.slice(0, 7) <= month && a.endDate.slice(0, 7) >= month;

export interface AbsenceInput {
  userId?: string;
  kind: AbsenceKind;
  startDate: string;
  endDate: string;
  periodKind: AbsencePeriodKind;
  startTime?: string;
  endTime?: string;
  minutes?: number;
  reason: string;
  /** Só gestão: lançamento direto já analisado. */
  status?: 'PENDENTE' | 'APROVADA' | 'REPROVADA';
  classification?: AbsenceClassification;
  adminNote?: string;
}

/** Validação do formulário (o banco valida de novo). null = ok. */
export function validateAbsence(i: AbsenceInput): string | null {
  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!ABSENCE_KINDS.includes(i.kind)) return 'Selecione o tipo da ocorrência.';
  if (!isDate(i.startDate)) return 'Informe a data da ocorrência.';
  const partial = i.periodKind === 'PARCIAL';
  if (PARTIAL_ONLY_KINDS.includes(i.kind) && !partial) return 'Este tipo é registrado por horário ou quantidade de horas.';
  if (!partial) {
    if (!isDate(i.endDate)) return 'Informe a data final.';
    if (i.endDate < i.startDate) return 'A data final não pode ser anterior à inicial.';
    if (datesInRange(i.startDate, i.endDate).length > 367) return 'Período muito longo (máximo de um ano).';
  } else {
    const hasRange = !!(i.startTime && i.endTime);
    if (!hasRange && !i.minutes) return 'Informe o horário (das/às) ou a quantidade de horas.';
    if (hasRange && partialMinutes(i) <= 0) return 'O horário final deve ser depois do inicial.';
    if (i.minutes != null && (i.minutes < 1 || i.minutes > 1440)) return 'Quantidade de horas inválida.';
  }
  if (i.reason.trim().length < 3) return 'Informe o motivo ou uma observação.';
  if (i.status === 'APROVADA' && !i.classification) return 'Informe a classificação.';
  if (i.status === 'REPROVADA' && !i.adminNote?.trim()) return 'Informe o motivo da reprovação.';
  return null;
}

// ---------------------------------------------------------------------------
// Persistência (RLS: colaborador = as próprias; gestão = todas)
// ---------------------------------------------------------------------------

export async function fetchAbsences(): Promise<Absence[]> {
  const s = getSupabaseClient() as any;
  const rows: any[] = [];
  for (let page = 0; page < 50; page++) {
    const { data, error } = await s.from('absences').select('*')
      .order('start_date', { ascending: false }).order('id').range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows.map(rowToAbsence);
}

export async function createAbsence(i: AbsenceInput): Promise<Absence> {
  const invalid = validateAbsence(i);
  if (invalid) throw new Error(invalid);
  const s = getSupabaseClient() as any;
  const partial = i.periodKind === 'PARCIAL';
  const { data, error } = await s.from('absences').insert({
    ...(i.userId ? { user_id: i.userId } : {}),
    kind: i.kind,
    start_date: i.startDate,
    end_date: partial ? i.startDate : i.endDate,
    period_kind: i.periodKind,
    start_time: partial && i.startTime && i.endTime ? i.startTime : null,
    end_time: partial && i.startTime && i.endTime ? i.endTime : null,
    minutes: partial && !(i.startTime && i.endTime) ? i.minutes ?? null : null,
    reason: i.reason.trim(),
    status: i.status || 'PENDENTE',
    classification: i.status === 'APROVADA' ? i.classification : null,
    admin_note: i.adminNote?.trim() || null,
  }).select().single();
  if (error) throw error;
  return rowToAbsence(data);
}

export async function reviewAbsence(id: string, status: 'APROVADA' | 'REPROVADA', classification?: AbsenceClassification, note?: string): Promise<Absence> {
  const s = getSupabaseClient() as any;
  const { data, error } = await s.rpc('absence_review', {
    p_id: id, p_status: status, p_classification: status === 'APROVADA' ? classification ?? null : null, p_note: note?.trim() || null,
  });
  if (error) throw error;
  return rowToAbsence(Array.isArray(data) ? data[0] : data);
}

export async function cancelAbsence(id: string, note?: string): Promise<Absence> {
  const s = getSupabaseClient() as any;
  const { data, error } = await s.rpc('absence_cancel', { p_id: id, p_note: note?.trim() || null });
  if (error) throw error;
  return rowToAbsence(Array.isArray(data) ? data[0] : data);
}

const DOCS_BUCKET = 'absence-docs';
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif';

/** Envia um comprovante para <dono>/<ocorrência>/arquivo e registra o metadado. */
export async function uploadAbsenceAttachment(absence: Pick<Absence, 'id' | 'userId'>, file: File): Promise<AbsenceAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`"${file.name}" passa de 10 MB.`);
  const s = getSupabaseClient() as any;
  const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-120);
  const path = `${absence.userId}/${absence.id}/${Date.now()}_${safe}`;
  const up = await s.storage.from(DOCS_BUCKET).upload(path, file, { upsert: false, contentType: file.type || undefined });
  if (up.error) throw up.error;
  const { data: auth } = await s.auth.getUser();
  const { data, error } = await s.from('absence_attachments').insert({
    absence_id: absence.id, storage_path: path, file_name: file.name, mime_type: file.type || null, size_bytes: file.size,
    uploaded_by: auth?.user?.id,
  }).select().single();
  if (error) throw error;
  return rowToAttachment(data);
}

const rowToAttachment = (r: any): AbsenceAttachment => ({
  id: String(r.id), absenceId: r.absence_id, storagePath: r.storage_path, fileName: r.file_name,
  mimeType: r.mime_type ?? undefined, sizeBytes: r.size_bytes ?? undefined, createdAt: r.created_at,
});

export async function fetchAbsenceAttachments(absenceIds: string[]): Promise<AbsenceAttachment[]> {
  if (!absenceIds.length) return [];
  const s = getSupabaseClient() as any;
  const { data, error } = await s.from('absence_attachments').select('*').in('absence_id', absenceIds).order('created_at');
  if (error) throw error;
  return (data || []).map(rowToAttachment);
}

export async function fetchAbsenceEvents(absenceId: string): Promise<AbsenceEvent[]> {
  const s = getSupabaseClient() as any;
  const { data, error } = await s.from('absence_events').select('*').eq('absence_id', absenceId).order('created_at');
  if (error) throw error;
  return (data || []).map((r: any) => ({
    id: String(r.id), action: r.action, status: r.status, classification: r.classification ?? undefined,
    note: r.note ?? undefined, actorName: r.actor_name ?? undefined, createdAt: r.created_at,
  }));
}

export async function absenceDocUrl(path: string): Promise<string> {
  const s = getSupabaseClient() as any;
  const { data, error } = await s.storage.from(DOCS_BUCKET).createSignedUrl(path, 120);
  if (error) throw error;
  return data.signedUrl as string;
}
