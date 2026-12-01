import { describe, expect, it } from 'vitest';
import { addMonthsKey, computeHourBank, hourBankMonths } from './hourBank';

const MIN = 60000;
const H = 60 * MIN;
const d = (dateKey: string, balanceMs: number) => ({ dateKey, balanceMs });

describe('banco de horas (CLT)', () => {
  it('prazo de 6 meses: último dia para compensar', () => {
    expect(addMonthsKey('2026-01-15', 6)).toBe('2026-07-14');
    expect(addMonthsKey('2026-08-31', 6)).toBe('2027-02-27'); // fevereiro: último dia − 1
  });

  it('acumula créditos e débitos (compensação FIFO)', () => {
    const r = computeHourBank([d('2026-11-03', 1 * H), d('2026-11-04', 30 * MIN), d('2026-11-05', -1 * H)], '2026-11-30');
    expect(r.balanceMs).toBe(30 * MIN);
    expect(r.credits).toEqual([{ dateKey: '2026-11-04', remainingMs: 30 * MIN, expiresKey: '2027-05-03' }]);
  });

  it('tolerância de 10 min/dia (art. 58 §1º) zera pequenas variações', () => {
    const r = computeHourBank([d('2026-11-03', 9 * MIN), d('2026-11-04', -10 * MIN), d('2026-11-05', 11 * MIN)], '2026-11-30');
    expect(r.balanceMs).toBe(11 * MIN);
    expect(r.toleratedDays).toBe(2);
  });

  it('limite de 2h extras/dia (art. 59): excedente fora do banco', () => {
    const r = computeHourBank([d('2026-11-03', 3 * H)], '2026-11-30');
    expect(r.balanceMs).toBe(2 * H);
    expect(r.overLimitMs).toBe(1 * H);
  });

  it('débito sem crédito fica em aberto e é quitado pelo próximo crédito', () => {
    const r = computeHourBank([d('2026-11-03', -8 * H), d('2026-11-04', 2 * H)], '2026-11-30');
    expect(r.debtMs).toBe(6 * H);
    expect(r.balanceMs).toBe(-6 * H);
    expect(r.creditMs).toBe(0);
  });

  it('crédito não compensado em 6 meses vence (pagar como extra, art. 59 §3º)', () => {
    const r = computeHourBank([d('2026-01-10', 2 * H), d('2026-11-03', -1 * H)], '2026-11-30');
    expect(r.expiredMs).toBe(2 * H);
    expect(r.balanceMs).toBe(-1 * H); // o crédito vencido não compensa o débito novo
  });

  it('aponta créditos que vencem em 30 dias', () => {
    const r = computeHourBank([d('2026-06-10', 1 * H), d('2026-11-03', 1 * H)], '2026-11-30');
    expect(r.nextExpiry).toEqual({ dateKey: '2026-12-09', ms: 1 * H });
    expect(r.expiringSoonMs).toBe(1 * H);
  });

  it('meses usados: prazo + atual', () => {
    expect(hourBankMonths('2026-11-30')).toEqual(['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
  });
});
