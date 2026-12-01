// Extrato do BANCO DE HORAS E DIAS de um funcionário — fonte única da Gestão
// de Horas e Dias, do extrato do colaborador e do card do Meu Ponto.
//
// Separação horas × dias (para não contar a mesma ausência duas vezes):
//   HORAS — diferença de cada jornada completa (trabalhado − previsto), com a
//           tolerância e o limite diário da CLT (lib/hourBank); trabalho em
//           dia sem jornada prevista entra inteiro (sem limite/tolerância);
//           lançamentos de horas da gestão entram como movimento livre.
//   DIAS  — dia previsto SEM REGISTRO = 1 dia devido (não vira −8h);
//           lançamentos em dias (folga trabalhada, compensação, desconto,
//           pagamento, ajuste). Dias justificados/compensados abonam a data
//           na própria folha (lib/pontoContext), então não geram "devido".
// Jornadas pendentes (incompletas, em andamento…) ficam fora até regularizar.

import { BankEntry, BankEntryKind, signedAmount } from './bankEntries';
import { computeHourBank, DayBalance, HourBankResult } from './hourBank';
import type { BankDayEffect } from './pontoContext';
import type { TimesheetRow } from './timesheet';
import { DEFAULT_HOUR_BANK_RULE, HourBankRule } from './workRules';

const WORKED = ['NORMAL', 'ACIMA_PREVISTO', 'CARGA_INFERIOR'];
const MIN = 60000;

export interface HoursBreakdown {
  previstoMs: number;
  trabalhadoMs: number;
  /** Positivo automático (após tolerância/limite) + trabalho em folga + HORA_EXTRA. */
  extrasMs: number;
  /** Negativo automático (após tolerância). */
  devidasMs: number;
  justificadasMs: number;
  compensadasMs: number;
  descontadasMs: number;
  pagasMs: number;
  ajustesMs: number; // assinado
  vencidasMs: number;
  acimaLimiteMs: number;
}

export interface DaysBreakdown {
  trabalhados: number;
  devidos: number;
  folgasTrabalhadas: number;
  justificados: number;
  compensados: number;
  descontados: number;
  pagos: number;
  ajustes: number; // assinado
}

export interface LedgerMonth {
  month: string; // YYYY-MM
  hours: HoursBreakdown;
  days: DaysBreakdown;
  /** Movimento líquido do mês no banco de horas e no de dias. */
  hoursNetMs: number;
  daysNet: number;
  /** Saldos ACUMULADOS ao fim do mês (considerando os meses anteriores). */
  hoursBalanceMs: number;
  daysBalance: number;
  pendencies: number;
}

export type MovementKind = 'JORNADA' | 'DIA_DEVIDO' | 'FOLGA_TRABALHADA_AUTO' | 'VENCIMENTO' | BankEntryKind;

export interface LedgerMovement {
  id: string;
  dateKey: string;
  kind: MovementKind;
  label: string;
  detail?: string;
  /** Efeito no banco de horas (ms, assinado) e no de dias. */
  hoursMs: number;
  days: number;
  entry?: BankEntry;
  /** Lançamento anulado (exibido, sem efeito). */
  voided?: boolean;
}

export interface EmployeeLedger {
  hours: HourBankResult;
  daysBalance: number;
  totals: { hours: HoursBreakdown; days: DaysBreakdown };
  months: LedgerMonth[];
  movements: LedgerMovement[];
  pendencies: number;
  firstKey?: string;
}

const emptyHours = (): HoursBreakdown => ({
  previstoMs: 0, trabalhadoMs: 0, extrasMs: 0, devidasMs: 0, justificadasMs: 0, compensadasMs: 0,
  descontadasMs: 0, pagasMs: 0, ajustesMs: 0, vencidasMs: 0, acimaLimiteMs: 0,
});
const emptyDays = (): DaysBreakdown => ({
  trabalhados: 0, devidos: 0, folgasTrabalhadas: 0, justificados: 0, compensados: 0, descontados: 0, pagos: 0, ajustes: 0,
});

const fmt = (ms: number) => { const m = Math.round(Math.abs(ms) / MIN); return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; };

export function buildEmployeeLedger(
  rows: TimesheetRow[],
  entries: BankEntry[],
  bankEffects: Map<string, BankDayEffect>,
  todayKey: string,
  rule: HourBankRule = DEFAULT_HOUR_BANK_RULE,
): EmployeeLedger {
  const items: DayBalance[] = [];
  const movements: LedgerMovement[] = [];
  const monthMap = new Map<string, { hours: HoursBreakdown; days: DaysBreakdown; pendencies: number }>();
  const bucket = (dk: string) => {
    const m = dk.slice(0, 7);
    let b = monthMap.get(m);
    if (!b) { b = { hours: emptyHours(), days: emptyDays(), pendencies: 0 }; monthMap.set(m, b); }
    return b;
  };
  const workedDays = new Set<string>();
  let pendencies = 0;

  for (const r of rows) {
    if (r.competenceKey > todayKey) continue;
    const b = bucket(r.competenceKey);
    const folga = bankEffects.get(r.competenceKey)?.folgaTrabalhada;
    if (r.situation === 'SEM_REGISTRO') {
      b.hours.previstoMs += r.expectedMs;
      b.days.devidos += 1;
      movements.push({ id: `dev:${r.key}`, dateKey: r.competenceKey, kind: 'DIA_DEVIDO', label: 'Dia sem registro', detail: `Previsto ${fmt(r.expectedMs)}`, hoursMs: 0, days: -1 });
      continue;
    }
    if (!r.journey) continue; // ocorrência sem jornada
    if (!WORKED.includes(r.situation) || r.balanceMs == null || r.workedMs == null) {
      if (['INCOMPLETA', 'INCONSISTENTE', 'ANOMALA'].includes(r.situation)) { b.pendencies++; pendencies++; }
      continue;
    }
    b.hours.previstoMs += r.expectedMs;
    b.hours.trabalhadoMs += r.workedMs;
    if (!workedDays.has(r.competenceKey)) { workedDays.add(r.competenceKey); b.days.trabalhados += 1; }
    if (folga) {
      movements.push({ id: `j:${r.key}`, dateKey: r.competenceKey, kind: 'JORNADA', label: 'Jornada (convertida em dia de folga trabalhada)', detail: `Trabalhado ${fmt(r.workedMs)}`, hoursMs: 0, days: 0 });
      continue;
    }
    const rest = r.expectedMs === 0;
    items.push({ dateKey: r.competenceKey, balanceMs: r.balanceMs, free: rest });
    movements.push({
      id: `j:${r.key}`, dateKey: r.competenceKey, kind: 'JORNADA',
      label: rest ? 'Trabalho em dia sem jornada prevista' : 'Jornada',
      detail: `Trabalhado ${fmt(r.workedMs)} · previsto ${fmt(r.expectedMs)}`,
      hoursMs: r.balanceMs, days: 0,
    });
  }

  for (const e of entries) {
    if (e.refDate > todayKey) continue;
    const voided = e.status !== 'ATIVO';
    const signed = signedAmount(e);
    const hoursMs = e.unit === 'HORAS' && !voided ? signed * MIN : 0;
    const days = e.unit === 'DIAS' && !voided ? signed : 0;
    movements.push({ id: `e:${e.id}`, dateKey: e.refDate, kind: e.kind, label: '', detail: e.reason, hoursMs, days, entry: e, voided });
    if (voided) continue;
    const b = bucket(e.refDate);
    if (e.unit === 'HORAS') {
      if (hoursMs) items.push({ dateKey: e.refDate, balanceMs: hoursMs, free: true });
      const ms = (e.minutes ?? 0) * MIN;
      if (e.kind === 'HORA_EXTRA') b.hours.extrasMs += ms;
      else if (e.kind === 'JUSTIFICADA') b.hours.justificadasMs += ms;
      else if (e.kind === 'COMPENSACAO') b.hours.compensadasMs += ms;
      else if (e.kind === 'DESCONTO') b.hours.descontadasMs += ms;
      else if (e.kind === 'PAGAMENTO') b.hours.pagasMs += ms;
      else if (e.kind === 'AJUSTE') b.hours.ajustesMs += hoursMs;
    } else {
      const d = e.days ?? 0;
      if (e.kind === 'FOLGA_TRABALHADA') b.days.folgasTrabalhadas += d;
      else if (e.kind === 'JUSTIFICADA') b.days.justificados += d;
      else if (e.kind === 'COMPENSACAO') b.days.compensados += d;
      else if (e.kind === 'DESCONTO') b.days.descontados += d;
      else if (e.kind === 'PAGAMENTO') b.days.pagos += d;
      else if (e.kind === 'AJUSTE') b.days.ajustes += days;
    }
  }

  const hours = computeHourBank(items, todayKey, rule);

  // Categorias automáticas de horas a partir do resultado dia a dia (já com
  // tolerância/limite): positivo → extras, negativo → devidas.
  const freeByDay = new Map<string, number>();
  for (const it of items) if (it.free) freeByDay.set(it.dateKey, (freeByDay.get(it.dateKey) || 0) + it.balanceMs);
  for (const d of hours.daily) {
    const b = bucket(d.dateKey);
    if (d.autoMs > 0) b.hours.extrasMs += d.autoMs;
    if (d.autoMs < 0) b.hours.devidasMs += -d.autoMs;
    b.hours.acimaLimiteMs += d.overLimitMs;
  }
  // Trabalho em dia sem previsto (livre, automático) conta como extra.
  for (const r of rows) {
    if (r.competenceKey > todayKey || !r.journey || !WORKED.includes(r.situation) || r.balanceMs == null) continue;
    if (r.expectedMs === 0 && !bankEffects.get(r.competenceKey)?.folgaTrabalhada) bucket(r.competenceKey).hours.extrasMs += r.balanceMs;
  }
  for (const x of hours.expirations) {
    bucket(x.dateKey).hours.vencidasMs += x.ms;
    movements.push({ id: `v:${x.dateKey}:${x.ms}`, dateKey: x.dateKey, kind: 'VENCIMENTO', label: 'Crédito vencido (pagar como hora extra)', detail: 'Prazo de compensação encerrado (CLT art. 59 §3º)', hoursMs: -x.ms, days: 0 });
  }
  // Tolerância/limite aplicados: anota no movimento da jornada.
  const dailyByKey = new Map(hours.daily.map((d) => [d.dateKey, d]));
  for (const mv of movements) {
    if (mv.kind !== 'JORNADA' || !mv.hoursMs) continue;
    const d = dailyByKey.get(mv.dateKey);
    if (d?.tolerated) mv.detail = `${mv.detail} · dentro da tolerância de ${rule.dailyToleranceMinutes} min`;
    if (d?.overLimitMs) mv.detail = `${mv.detail} · ${fmt(d.overLimitMs)} acima do limite de ${rule.dailyExtraLimitMinutes / 60}h/dia`;
  }

  // Meses em ordem, com saldos acumulados.
  const monthKeys = Array.from(monthMap.keys()).sort();
  let daysBalance = 0;
  const months: LedgerMonth[] = [];
  const lastBalanceUpTo = (monthKey: string) => {
    let bal = 0;
    for (const d of hours.daily) { if (d.dateKey.slice(0, 7) <= monthKey) bal = d.balanceAfterMs; else break; }
    // vencimentos dentro do mês após o último movimento também reduzem o saldo
    const lastDay = hours.daily.filter((d) => d.dateKey.slice(0, 7) <= monthKey).pop()?.dateKey ?? '';
    for (const x of hours.expirations) if (x.dateKey > lastDay && x.dateKey.slice(0, 7) <= monthKey) bal -= x.ms;
    return bal;
  };
  for (const m of monthKeys) {
    const b = monthMap.get(m)!;
    const daysNet = b.days.folgasTrabalhadas + b.days.descontados + b.days.ajustes - b.days.devidos - b.days.compensados - b.days.pagos;
    daysBalance += daysNet;
    const hoursNetMs = b.hours.extrasMs - b.hours.devidasMs + b.hours.descontadasMs - b.hours.compensadasMs - b.hours.pagasMs + b.hours.ajustesMs - b.hours.vencidasMs;
    months.push({ month: m, hours: b.hours, days: b.days, hoursNetMs, daysNet, hoursBalanceMs: lastBalanceUpTo(m), daysBalance, pendencies: b.pendencies });
  }

  const totals = { hours: emptyHours(), days: emptyDays() };
  for (const m of months) {
    (Object.keys(totals.hours) as (keyof HoursBreakdown)[]).forEach((k) => { totals.hours[k] += m.hours[k]; });
    (Object.keys(totals.days) as (keyof DaysBreakdown)[]).forEach((k) => { totals.days[k] += m.days[k]; });
  }

  movements.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || (a.entry ? 1 : 0) - (b.entry ? 1 : 0));
  return { hours, daysBalance, totals, months, movements, pendencies, firstKey: monthKeys[0] ? `${monthKeys[0]}-01` : undefined };
}
