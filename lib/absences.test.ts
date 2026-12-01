import { describe, expect, it } from 'vitest';
import {
  Absence, absenceEffectsByDate, absenceInMonth, absencePeriodLabel, applyAbono, datesInRange, partialMinutes, validateAbsence,
} from './absences';
import { buildTimesheetRows } from './timesheet';

const H = 3600e3;
const base = (over: Partial<Absence>): Absence => ({
  id: 'a1', userId: 'u1', employeeName: 'Ana', kind: 'ATESTADO_MEDICO', startDate: '2026-11-10', endDate: '2026-11-11',
  periodKind: 'DIA_INTEIRO', reason: 'consulta', status: 'APROVADA', classification: 'JUSTIFICADA',
  origin: 'COLABORADOR', createdAt: '2026-11-09T10:00:00Z', ...over,
});
const who = { userId: 'u1', name: 'Ana' };

describe('absences — regras', () => {
  it('datas do período, inclusive, atravessando o mês', () => {
    expect(datesInRange('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
  });

  it('só APROVADAS geram efeito; pendente/reprovada/cancelada não', () => {
    for (const status of ['PENDENTE', 'REPROVADA', 'CANCELADA'] as const) {
      expect(absenceEffectsByDate([base({ status })], who).size).toBe(0);
    }
    expect(absenceEffectsByDate([base({})], who).size).toBe(2);
  });

  it('só do próprio funcionário (por user_id)', () => {
    expect(absenceEffectsByDate([base({ userId: 'u2' })], who).size).toBe(0);
  });

  it('justificada/abonada abonam o dia; injustificada só identifica', () => {
    const just = absenceEffectsByDate([base({})], who).get('2026-11-10');
    expect(applyAbono(8 * H, just)).toBe(0);
    const inj = absenceEffectsByDate([base({ kind: 'FALTA_INJUSTIFICADA', classification: 'INJUSTIFICADA' })], who).get('2026-11-10');
    expect(applyAbono(8 * H, inj)).toBe(8 * H);
    expect(inj?.labels[0]).toBe('Falta injustificada (injustificada)');
  });

  it('parcial abona só os minutos (horário ou quantidade)', () => {
    const atraso = base({ kind: 'ATRASO', periodKind: 'PARCIAL', startDate: '2026-11-12', endDate: '2026-11-12', startTime: '08:00', endTime: '08:45' });
    expect(partialMinutes(atraso)).toBe(45);
    const eff = absenceEffectsByDate([atraso], who).get('2026-11-12');
    expect(applyAbono(8 * H, eff)).toBe(8 * H - 45 * 60000);
    expect(eff?.labels[0]).toBe('Atraso 0h45 (justificada)');
    expect(absencePeriodLabel(atraso)).toBe('12/11/2026 · 08:00–08:45');
    expect(absencePeriodLabel(base({ periodKind: 'PARCIAL', minutes: 90, endDate: '2026-11-10' }))).toBe('10/11/2026 · 1h30');
  });

  it('pertence ao mês quando o período toca a competência', () => {
    expect(absenceInMonth(base({ startDate: '2026-10-30', endDate: '2026-11-02' }), '2026-11')).toBe(true);
    expect(absenceInMonth(base({}), '2026-12')).toBe(false);
  });

  it('validação do formulário', () => {
    const ok = { kind: 'ATESTADO_MEDICO' as const, startDate: '2026-11-10', endDate: '2026-11-10', periodKind: 'DIA_INTEIRO' as const, reason: 'consulta' };
    expect(validateAbsence(ok)).toBeNull();
    expect(validateAbsence({ ...ok, endDate: '2026-11-09' })).toMatch(/anterior/);
    expect(validateAbsence({ ...ok, reason: ' ' })).toMatch(/motivo/);
    expect(validateAbsence({ ...ok, kind: 'ATRASO' })).toMatch(/horário/);
    expect(validateAbsence({ ...ok, kind: 'ATRASO', periodKind: 'PARCIAL' })).toMatch(/horário/);
    expect(validateAbsence({ ...ok, kind: 'ATRASO', periodKind: 'PARCIAL', startTime: '09:00', endTime: '08:00' })).toMatch(/depois/);
    expect(validateAbsence({ ...ok, status: 'APROVADA' })).toMatch(/classificação/);
    expect(validateAbsence({ ...ok, status: 'REPROVADA' })).toMatch(/reprovação/);
  });
});

describe('absences — folha de ponto', () => {
  const NOW = new Date('2026-11-30T12:00:00').getTime();
  const sched = (dk: string) => (new Date(`${dk}T12:00:00`).getDay() % 6 === 0 ? 0 : 8 * H);
  const rowsWith = (list: Absence[]) => {
    const effects = absenceEffectsByDate(list, who);
    const occ: Record<string, string> = {};
    effects.forEach((e, dk) => { occ[dk] = e.labels.join(' · '); });
    return buildTimesheetRows([], {
      monthKey: '2026-11', nowMs: NOW, trackingStartKey: '2026-11-01',
      expectedMsForDate: (dk) => applyAbono(sched(dk), effects.get(dk)), occurrences: occ,
    });
  };

  it('atestado aprovado: dias viram Ocorrência sem débito', () => {
    const r = rowsWith([base({})]).filter((x) => x.competenceKey === '2026-11-10' || x.competenceKey === '2026-11-11');
    expect(r.map((x) => x.situation)).toEqual(['OCORRENCIA', 'OCORRENCIA']);
    expect(r[0].occurrence).toBe('Atestado médico (justificada)');
    expect(r.every((x) => x.expectedMs === 0 && x.balanceMs == null)).toBe(true);
  });

  it('falta injustificada aprovada: identificada e com débito do previsto', () => {
    const r = rowsWith([base({ kind: 'FALTA_INJUSTIFICADA', classification: 'INJUSTIFICADA', endDate: '2026-11-10' })])
      .find((x) => x.competenceKey === '2026-11-10')!;
    expect(r.situation).toBe('SEM_REGISTRO');
    expect(r.occurrence).toBe('Falta injustificada (injustificada)');
    expect(r.balanceMs).toBe(-8 * H);
  });

  it('pendente não aparece na folha', () => {
    const r = rowsWith([base({ status: 'PENDENTE' })]).find((x) => x.competenceKey === '2026-11-10')!;
    expect(r.situation).toBe('SEM_REGISTRO');
    expect(r.occurrence).toBeUndefined();
  });
});
