// Lançamentos MANUAIS do banco de horas/dias (0125). Só a gestão grava; o
// colaborador lê os próprios (extrato). Nada é apagado — anulação auditada.

import { getSupabaseClient } from './supabaseClient';

export type BankUnit = 'HORAS' | 'DIAS';
export type BankEntryKind =
  | 'HORA_EXTRA' | 'FOLGA_TRABALHADA' | 'JUSTIFICADA' | 'COMPENSACAO' | 'DESCONTO' | 'PAGAMENTO' | 'AJUSTE';
export type BankDirection = 'CREDITO' | 'DEBITO' | 'NEUTRO';

export interface BankEntry {
  id: string;
  userId: string;
  employeeName: string;
  unit: BankUnit;
  kind: BankEntryKind;
  direction: BankDirection;
  refDate: string; // YYYY-MM-DD
  minutes?: number;
  days?: number;
  reason: string;
  status: 'ATIVO' | 'ANULADO';
  voidReason?: string;
  voidedByName?: string;
  voidedAt?: string;
  createdByName?: string;
  createdAt: string;
}

export interface BankKindInfo {
  label: string;
  units: BankUnit[];
  /** Direção fixa (o AJUSTE escolhe). */
  direction?: BankDirection;
  help: string;
}

export const BANK_KIND_INFO: Record<BankEntryKind, BankKindInfo> = {
  HORA_EXTRA: { label: 'Horas extras', units: ['HORAS'], direction: 'CREDITO', help: 'Horas trabalhadas que não estão nas batidas. Crédito no banco.' },
  FOLGA_TRABALHADA: { label: 'Dia trabalhado em folga', units: ['DIAS'], direction: 'CREDITO', help: 'Crédito em dias. As horas batidas nessa data deixam de ir para o banco de horas (viram o dia).' },
  JUSTIFICADA: { label: 'Justificativa', units: ['HORAS', 'DIAS'], direction: 'NEUTRO', help: 'Abona a jornada prevista da data: a ausência não gera débito.' },
  COMPENSACAO: { label: 'Compensação', units: ['HORAS', 'DIAS'], direction: 'DEBITO', help: 'Folga ou saída compensada com o banco: abona a data e debita o saldo.' },
  DESCONTO: { label: 'Desconto em folha', units: ['HORAS', 'DIAS'], direction: 'CREDITO', help: 'Débito descontado no salário: quita horas/dias devidos.' },
  PAGAMENTO: { label: 'Pagamento em folha', units: ['HORAS', 'DIAS'], direction: 'DEBITO', help: 'Crédito pago como hora extra/dia: abate o saldo.' },
  AJUSTE: { label: 'Ajuste manual', units: ['HORAS', 'DIAS'], help: 'Correção do saldo (crédito ou débito) com justificativa.' },
};
export const BANK_KINDS = Object.keys(BANK_KIND_INFO) as BankEntryKind[];

export function rowToBankEntry(r: any): BankEntry {
  return {
    id: String(r.id),
    userId: r.user_id,
    employeeName: r.employee_name || '',
    unit: r.unit,
    kind: r.kind,
    direction: r.direction,
    refDate: r.ref_date,
    minutes: r.minutes ?? undefined,
    days: r.days != null ? Number(r.days) : undefined,
    reason: r.reason || '',
    status: r.status,
    voidReason: r.void_reason ?? undefined,
    voidedByName: r.voided_by_name ?? undefined,
    voidedAt: r.voided_at ?? undefined,
    createdByName: r.created_by_name ?? undefined,
    createdAt: r.created_at,
  };
}

/** Efeito assinado no saldo: minutos (HORAS) ou dias (DIAS). JUSTIFICADA = 0. */
export const signedAmount = (e: Pick<BankEntry, 'unit' | 'direction' | 'minutes' | 'days'>): number => {
  const v = e.unit === 'HORAS' ? e.minutes ?? 0 : e.days ?? 0;
  return e.direction === 'CREDITO' ? v : e.direction === 'DEBITO' ? -v : 0;
};

export interface BankEntryInput {
  userId: string;
  unit: BankUnit;
  kind: BankEntryKind;
  direction?: BankDirection;
  refDate: string;
  minutes?: number;
  days?: number;
  reason: string;
}

export function validateBankEntry(i: BankEntryInput): string | null {
  const info = BANK_KIND_INFO[i.kind];
  if (!info) return 'Selecione o tipo do lançamento.';
  if (!i.userId) return 'Selecione o funcionário.';
  if (!info.units.includes(i.unit)) return `${info.label} é lançado em ${info.units[0] === 'HORAS' ? 'horas' : 'dias'}.`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.refDate)) return 'Informe a data.';
  if (i.unit === 'HORAS' && !(i.minutes && i.minutes > 0)) return 'Informe a quantidade de horas.';
  if (i.unit === 'DIAS' && !(i.days && i.days > 0 && i.days <= 366)) return 'Informe a quantidade de dias.';
  if (i.unit === 'DIAS' && Math.round(i.days! * 2) !== i.days! * 2) return 'Dias em múltiplos de meio dia (0,5).';
  if (i.kind === 'AJUSTE' && i.direction !== 'CREDITO' && i.direction !== 'DEBITO') return 'Escolha se o ajuste é crédito ou débito.';
  if (i.reason.trim().length < 3) return 'Informe a justificativa.';
  return null;
}

export async function fetchBankEntries(userId?: string): Promise<BankEntry[]> {
  const s = getSupabaseClient() as any;
  let q = s.from('hour_bank_entries').select('*').order('ref_date', { ascending: true }).order('created_at', { ascending: true });
  if (userId) q = q.eq('user_id', userId);
  const { data, error } = await q.limit(10000);
  if (error) throw error;
  return (data || []).map(rowToBankEntry);
}

export async function createBankEntry(i: BankEntryInput): Promise<BankEntry> {
  const invalid = validateBankEntry(i);
  if (invalid) throw new Error(invalid);
  const s = getSupabaseClient() as any;
  const { data, error } = await s.from('hour_bank_entries').insert({
    user_id: i.userId,
    unit: i.unit,
    kind: i.kind,
    direction: i.kind === 'AJUSTE' ? i.direction : BANK_KIND_INFO[i.kind].direction,
    ref_date: i.refDate,
    minutes: i.unit === 'HORAS' ? i.minutes : null,
    days: i.unit === 'DIAS' ? i.days : null,
    reason: i.reason.trim(),
  }).select().single();
  if (error) throw error;
  return rowToBankEntry(data);
}

export async function voidBankEntry(id: string, reason: string): Promise<BankEntry> {
  const s = getSupabaseClient() as any;
  const { data, error } = await s.rpc('hour_bank_entry_void', { p_id: id, p_reason: reason.trim() });
  if (error) throw error;
  return rowToBankEntry(Array.isArray(data) ? data[0] : data);
}
