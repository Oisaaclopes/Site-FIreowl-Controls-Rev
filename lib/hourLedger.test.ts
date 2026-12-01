import { describe, expect, it } from 'vitest';
import { BankEntry } from './bankEntries';
import { buildEmployeeLedger } from './hourLedger';
import { buildPersonContext } from './pontoContext';
import { normalizeSchedule, DEFAULT_SCHEDULE } from './schedule';
import { buildTimesheetRows } from './timesheet';
import { TimePunch } from './types';

const H = 3600e3;
const who = { userId: 'u1', name: 'Ana' };
const at = (dk: string, hm: string) => new Date(`${dk}T${hm}:00`).getTime();
let n = 0;
const day = (dk: string, e: string, s: string): TimePunch[] => (['ENTRADA', 'SAIDA'] as const).map((type, i) => ({
  id: `p${n++}`, userId: 'u1', employeeName: 'Ana', timestamp: '', type, locationStr: '', lat: 0, lng: 0, status: 'APROVADO', at: at(dk, i ? s : e),
}));
const entry = (over: Partial<BankEntry>): BankEntry => ({
  id: `e${n++}`, userId: 'u1', employeeName: 'Ana', unit: 'HORAS', kind: 'HORA_EXTRA', direction: 'CREDITO', refDate: '2026-11-10',
  minutes: 60, reason: 'teste', status: 'ATIVO', createdAt: '2026-11-11T00:00:00Z', ...over,
});

// Escala: seg–sex 8h previstas (padrão sem almoço para simplificar o cálculo).
const sched = normalizeSchedule(DEFAULT_SCHEDULE).map((d, i) => ({ ...d, works: i >= 1 && i <= 5, start: '08:00', end: '16:00', lunchMinutes: 0 }));

function ledger(punches: TimePunch[], entries: BankEntry[] = [], today = '2026-11-30') {
  const ctx = buildPersonContext(who, sched, { holidays: {}, dayEntries: [], absences: [], bankEntries: entries });
  const rows = buildTimesheetRows(punches, {
    monthKey: '2026-11', nowMs: at(today, '23:00'), trackingStartKey: '2026-11-09',
    expectedMsForDate: ctx.expectedMsForDate, occurrences: ctx.occurrencesForMonth('2026-11'),
  });
  return buildEmployeeLedger(rows, entries, ctx.bankEffects, today);
}

describe('extrato do banco de horas e dias', () => {
  // seg 09/11 a sex 13/11
  const week = [...day('2026-11-09', '08:00', '17:00'), ...day('2026-11-10', '08:00', '16:00'), ...day('2026-11-11', '08:00', '15:00')];

  it('horas: +1h e −1h compensam; dias sem registro viram dias devidos (não −8h)', () => {
    const l = ledger(week, [], '2026-11-13');
    expect(l.hours.balanceMs).toBe(0);
    expect(l.totals.hours.extrasMs).toBe(1 * H);
    expect(l.totals.hours.devidasMs).toBe(1 * H);
    expect(l.totals.days.trabalhados).toBe(3);
    expect(l.totals.days.devidos).toBe(1); // 12/11 (13/11 é hoje)
    expect(l.daysBalance).toBe(-1);
  });

  it('compensação em dias abona a data (sem devido) e debita 1 dia', () => {
    const l = ledger(week, [entry({ unit: 'DIAS', kind: 'COMPENSACAO', direction: 'DEBITO', refDate: '2026-11-12', minutes: undefined, days: 1 })], '2026-11-13');
    expect(l.totals.days.devidos).toBe(0);
    expect(l.totals.days.compensados).toBe(1);
    expect(l.daysBalance).toBe(-1);
  });

  it('justificativa em dias abona sem debitar', () => {
    const l = ledger(week, [entry({ unit: 'DIAS', kind: 'JUSTIFICADA', direction: 'NEUTRO', refDate: '2026-11-12', minutes: undefined, days: 1 })], '2026-11-13');
    expect(l.totals.days.devidos).toBe(0);
    expect(l.daysBalance).toBe(0);
  });

  it('hora extra manual, pagamento e desconto movem o saldo de horas', () => {
    const l = ledger(week, [
      entry({ kind: 'HORA_EXTRA', minutes: 180, refDate: '2026-11-09' }), // sem limite de 2h (manual)
      entry({ kind: 'PAGAMENTO', direction: 'DEBITO', minutes: 60, refDate: '2026-11-11' }),
    ], '2026-11-13');
    expect(l.hours.balanceMs).toBe(2 * H); // +1 +3 −1(dia 11) −1(pago)
    expect(l.totals.hours.pagasMs).toBe(1 * H);
  });

  it('lançamento anulado aparece no extrato sem efeito', () => {
    const l = ledger(week, [entry({ minutes: 300, status: 'ANULADO' })], '2026-11-13');
    expect(l.hours.balanceMs).toBe(0);
    expect(l.movements.find((m) => m.entry)?.voided).toBe(true);
  });

  it('folga trabalhada: o dia vira crédito em dias e as horas saem do banco', () => {
    const sat = day('2026-11-14', '08:00', '14:00'); // sábado, sem previsto
    const sem = ledger([...week, ...sat], [], '2026-11-16');
    expect(sem.hours.balanceMs).toBe(6 * H); // sem conversão: 6h livres
    const com = ledger([...week, ...sat], [entry({ unit: 'DIAS', kind: 'FOLGA_TRABALHADA', refDate: '2026-11-14', minutes: undefined, days: 1 })], '2026-11-16');
    expect(com.hours.balanceMs).toBe(0);
    expect(com.totals.days.folgasTrabalhadas).toBe(1);
  });

  it('saldo acumulado por mês', () => {
    const l = ledger(week, [], '2026-11-13');
    expect(l.months).toHaveLength(1);
    expect(l.months[0].daysBalance).toBe(-1);
    expect(l.months[0].hoursBalanceMs).toBe(0);
  });
});
