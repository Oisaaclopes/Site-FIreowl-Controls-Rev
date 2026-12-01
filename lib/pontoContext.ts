// Contexto ÚNICO de jornada prevista e ocorrências por funcionário — usado pela
// Folha (tela/PDF/Excel), pelo card do Meu Ponto e pela Gestão de Horas e Dias.
// Assim todos chegam ao MESMO saldo.
//
// Previsto do dia = escala do funcionário
//   − feriado / folga / atestado legado (day_entries)
//   − abono de faltas/atestados APROVADOS (absences, 0124)
//   − JUSTIFICADA / COMPENSACAO lançadas pela gestão (hour_bank_entries, 0125)

import { Absence, absenceEffectsByDate, applyAbono } from './absences';
import { BANK_KIND_INFO, BankEntry } from './bankEntries';
import type { DayEntry } from './dayentries';
import { dayExpectedMs, WorkSchedule } from './schedule';

export interface PersonRef { userId?: string; name: string }

export interface PontoDayData {
  holidays: Record<string, { name: string }>;
  dayEntries: DayEntry[];
  absences: Absence[];
  bankEntries: BankEntry[];
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtMin = (min: number) => `${Math.floor(min / 60)}h${pad2(min % 60)}`;
const fmtDays = (d: number) => `${String(d).replace('.', ',')} dia${d === 1 ? '' : 's'}`;

const isMine = (who: PersonRef) => (x: { userId?: string; employeeName?: string }) =>
  who.userId && x.userId ? x.userId === who.userId : x.employeeName === who.name;

export interface BankDayEffect {
  /** Fração do previsto do dia abonada (1 = dia inteiro). */
  dayFraction: number;
  /** Minutos abonados no dia. */
  abonoMs: number;
  /** A gestão converteu o trabalho do dia em "dia trabalhado em folga". */
  folgaTrabalhada: boolean;
  labels: string[];
}

/** Efeito dos lançamentos ATIVOS de um funcionário, por data. */
export function bankEffectsByDate(entries: BankEntry[], who: PersonRef): Map<string, BankDayEffect> {
  const map = new Map<string, BankDayEffect>();
  const get = (dk: string) => {
    let e = map.get(dk);
    if (!e) { e = { dayFraction: 0, abonoMs: 0, folgaTrabalhada: false, labels: [] }; map.set(dk, e); }
    return e;
  };
  for (const e of entries.filter((x) => x.status === 'ATIVO').filter(isMine(who))) {
    const info = BANK_KIND_INFO[e.kind];
    const amount = e.unit === 'HORAS' ? fmtMin(e.minutes ?? 0) : fmtDays(e.days ?? 0);
    const sign = e.direction === 'CREDITO' ? '+' : e.direction === 'DEBITO' ? '−' : '';
    const label = `${info.label} ${sign}${amount}`;
    const abates = e.kind === 'JUSTIFICADA' || e.kind === 'COMPENSACAO';
    if (e.unit === 'DIAS' && abates) {
      // Dias a partir da data; meio dia abona metade do previsto do dia.
      let left = e.days ?? 0;
      for (let d = parseKey(e.refDate); left > 0; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
        const x = get(keyOf(d));
        x.dayFraction = Math.min(1, x.dayFraction + Math.min(1, left));
        if (keyOf(d) === e.refDate) x.labels.push(label);
        left -= 1;
      }
      continue;
    }
    const x = get(e.refDate);
    x.labels.push(label);
    if (e.unit === 'HORAS' && abates) x.abonoMs += (e.minutes ?? 0) * 60000;
    if (e.kind === 'FOLGA_TRABALHADA') x.folgaTrabalhada = true;
  }
  return map;
}

export interface PersonContext {
  expectedMsForDate: (dateKey: string) => number;
  occurrencesForMonth: (month: string) => Record<string, string>;
  bankEffects: Map<string, BankDayEffect>;
}

/** Monta o contexto de um funcionário (memoize por pessoa no chamador). */
export function buildPersonContext(who: PersonRef, schedule: WorkSchedule, data: PontoDayData): PersonContext {
  const absenceFx = absenceEffectsByDate(data.absences, who);
  const bankFx = bankEffectsByDate(data.bankEntries, who);
  // Ocorrências do dia ainda associadas pelo NOME (day_entries.user_id é o autor).
  const legacyByDate = new Map<string, DayEntry[]>();
  for (const e of data.dayEntries) {
    if (e.employeeName !== who.name) continue;
    legacyByDate.set(e.refDate, [...(legacyByDate.get(e.refDate) || []), e]);
  }

  const expectedMsForDate = (dk: string): number => {
    if (data.holidays[dk]) return 0;
    if ((legacyByDate.get(dk) || []).some((e) => e.kind === 'ATESTADO' || e.kind === 'FOLGA')) return 0;
    let exp = applyAbono(dayExpectedMs(schedule, parseKey(dk).getDay()), absenceFx.get(dk));
    const b = bankFx.get(dk);
    if (b) exp = Math.max(0, exp * (1 - b.dayFraction) - b.abonoMs);
    return exp;
  };

  const occurrencesForMonth = (month: string): Record<string, string> => {
    const map: Record<string, string> = {};
    const add = (dk: string, text: string) => { map[dk] = [map[dk], text].filter(Boolean).join(' · '); };
    for (const dk of Object.keys(data.holidays)) if (dk.startsWith(month)) add(dk, `Feriado: ${data.holidays[dk].name}`);
    legacyByDate.forEach((list, dk) => {
      if (!dk.startsWith(month)) return;
      for (const e of list) {
        if (e.kind === 'FERIADO') continue; // feriado vem da tabela de feriados
        const kind = e.kind === 'ATESTADO' ? 'Atestado' : e.kind === 'FOLGA' ? 'Folga' : 'Observação';
        add(dk, `${kind}${e.note ? `: ${e.note}` : ''}`);
      }
    });
    absenceFx.forEach((eff, dk) => { if (dk.startsWith(month)) eff.labels.forEach((l) => add(dk, l)); });
    bankFx.forEach((eff, dk) => { if (dk.startsWith(month)) eff.labels.forEach((l) => add(dk, l)); });
    return map;
  };

  return { expectedMsForDate, occurrencesForMonth, bankEffects: bankFx };
}
