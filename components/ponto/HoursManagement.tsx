'use client';

import React, { useMemo, useState } from 'react';
import { Badge } from '@/components/DataListRow';
import { showToast } from '@/components/ui/Feedback';
import {
  BANK_KIND_INFO, BANK_KINDS, BankDirection, BankEntryKind, BankUnit, createBankEntry, validateBankEntry, voidBankEntry,
} from '@/lib/bankEntries';
import { DaysBreakdown, EmployeeLedger, HoursBreakdown, LedgerMovement } from '@/lib/hourLedger';
import type { PersonRef, PontoDayData } from '@/lib/pontoContext';
import type { WorkSchedule } from '@/lib/schedule';
import { DEFAULT_HOUR_BANK_RULE } from '@/lib/workRules';
import type { TimePunch } from '@/lib/types';
import { useEmployeeLedger } from './useEmployeeLedger';

/**
 * Gestão de Horas e Dias.
 *  - Gestão (ADMINISTRATIVO/GESTOR): saldos de todos, extrato completo de
 *    qualquer funcionário/período e lançamentos manuais auditados.
 *  - Demais perfis: o PRÓPRIO extrato (somente leitura) e as horas disponíveis.
 * Fonte única: lib/hourLedger (mesma regra do card e da Folha).
 */
export interface HoursManagementProps {
  isManager: boolean;
  self: PersonRef;
  people: { key: string; userId?: string; name: string }[];
  scheduleFor: (p: PersonRef) => WorkSchedule;
  data: PontoDayData;
  reloadKey: number;
  /** Batidas em memória (tempo real) — unidas ao histórico. */
  livePunches?: TimePunch[];
  onEntriesChanged: () => void | Promise<void>;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const fmtH = (ms: number, signed = false) => {
  const sign = ms < 0 ? '−' : signed && ms > 0 ? '+' : '';
  const m = Math.round(Math.abs(ms) / 60000);
  return `${sign}${Math.floor(m / 60)}h${pad2(m % 60)}`;
};
const fmtD = (d: number, signed = false) => {
  const sign = d < 0 ? '−' : signed && d > 0 ? '+' : '';
  const v = Math.abs(d);
  return `${sign}${Number.isInteger(v) ? v : v.toFixed(1).replace('.', ',')} ${v === 1 ? 'dia' : 'dias'}`;
};
const br = (k: string) => k.split('-').reverse().join('/');
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const monthName = (m: string) => { const [y, mm] = m.split('-').map(Number); return `${MONTHS[mm - 1]} ${y}`; };
const tone = (v: number) => (Math.round(v * 100) === 0 ? 'text-fg' : v > 0 ? 'text-emerald-600' : 'text-amber-600');
const inputCls = 'w-full border border-border rounded-lg p-2.5 text-sm text-fg bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20';
const labelCls = 'block text-fg-secondary mb-1 font-semibold uppercase text-[11px]';
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

export const HoursManagement: React.FC<HoursManagementProps> = (props) => {
  const { isManager, self, people } = props;
  const [selected, setSelected] = useState<string | null>(null);
  const [formFor, setFormFor] = useState<string | null | undefined>(undefined); // undefined = fechado
  const employees = people.filter((p) => p.userId);
  const person = isManager ? employees.find((p) => p.userId === selected) || null : self;

  return (
    <div className="space-y-4">
      {isManager && !person && (
        <div className="bg-surface rounded-xl shadow-sm p-4 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="font-display text-sm font-bold uppercase tracking-wide text-primary">Gestão de horas e dias</h3>
              <p className="text-[11px] text-fg-muted">Saldos acumulados de todo o histórico. Abra um funcionário para ver o extrato e lançar.</p>
            </div>
            <button type="button" onClick={() => setFormFor(null)}
              className="inline-flex items-center gap-1.5 bg-navy hover:bg-navy-3 text-white text-xs font-semibold px-3 py-2.5 rounded-lg min-h-[44px]">
              <span className="material-symbols-outlined text-base">add</span> Novo lançamento
            </button>
          </div>
          {employees.length === 0 ? <p className="text-xs text-fg-muted">Nenhum funcionário participa do ponto.</p> : (
            <div className="overflow-x-auto -mx-4 md:mx-0">
              <table className="w-full min-w-[520px] text-xs">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-fg-muted border-b border-border">
                    <th className="py-2 px-4 md:px-2">Funcionário</th>
                    <th className="py-2 px-2 text-right">Saldo de horas</th>
                    <th className="py-2 px-2 text-right">Saldo de dias</th>
                    <th className="py-2 px-2 text-right">Pendências</th>
                    <th className="py-2 px-2" />
                  </tr>
                </thead>
                <tbody>
                  {employees.map((p) => (
                    <OverviewRow key={p.userId} person={p} {...props} onOpen={() => setSelected(p.userId!)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {person && (
        <EmployeeStatement
          {...props}
          person={person}
          onBack={isManager ? () => setSelected(null) : undefined}
          onNewEntry={isManager ? () => setFormFor(person.userId!) : undefined}
        />
      )}

      {formFor !== undefined && isManager && (
        <EntryForm
          employees={employees}
          initialUserId={formFor || ''}
          onClose={() => setFormFor(undefined)}
          onSaved={async () => { setFormFor(undefined); await props.onEntriesChanged(); }}
        />
      )}
    </div>
  );
};

const OverviewRow: React.FC<HoursManagementProps & { person: PersonRef; onOpen: () => void }> = ({ person, scheduleFor, data, reloadKey, livePunches, onOpen }) => {
  const schedule = useMemo(() => scheduleFor(person), [scheduleFor, person]);
  const { ledger, loading, error } = useEmployeeLedger(person, schedule, data, reloadKey, livePunches);
  return (
    <tr className="border-b border-border last:border-0">
      <td className="py-2.5 px-4 md:px-2 font-semibold text-fg">{person.name}</td>
      <td className={`py-2.5 px-2 text-right font-data-mono font-bold ${ledger ? tone(ledger.hours.balanceMs) : 'text-fg-muted'}`}>
        {ledger ? fmtH(ledger.hours.balanceMs, true) : loading ? '…' : error ? 'erro' : '—'}
      </td>
      <td className={`py-2.5 px-2 text-right font-data-mono font-bold ${ledger ? tone(ledger.daysBalance) : 'text-fg-muted'}`}>
        {ledger ? fmtD(ledger.daysBalance, true) : loading ? '…' : '—'}
      </td>
      <td className="py-2.5 px-2 text-right">{ledger?.pendencies ? <Badge color="amber">{ledger.pendencies}</Badge> : <span className="text-fg-muted">0</span>}</td>
      <td className="py-2.5 px-2 text-right">
        <button type="button" onClick={onOpen} className="min-h-[36px] rounded-lg border border-border px-3 text-[11px] font-semibold text-primary hover:border-primary">Extrato</button>
      </td>
    </tr>
  );
};

// ---------------------------------------------------------------------------
// Extrato de um funcionário (gestão ou o próprio)
// ---------------------------------------------------------------------------
const EmployeeStatement: React.FC<HoursManagementProps & {
  person: PersonRef; onBack?: () => void; onNewEntry?: () => void;
}> = ({ isManager, person, scheduleFor, data, reloadKey, livePunches, onBack, onNewEntry, onEntriesChanged }) => {
  const schedule = useMemo(() => scheduleFor(person), [scheduleFor, person]);
  const { ledger, loading, error } = useEmployeeLedger(person, schedule, data, reloadKey, livePunches);
  const [year, setYear] = useState(() => String(new Date().getFullYear()));
  const [month, setMonth] = useState(''); // '' = ano inteiro

  const years = useMemo(() => {
    const ys = new Set((ledger?.months || []).map((m) => m.month.slice(0, 4)));
    ys.add(String(new Date().getFullYear()));
    return Array.from(ys).sort().reverse();
  }, [ledger]);
  const period = month ? `${year}-${month}` : year;
  const monthsOfPeriod = (ledger?.months || []).filter((m) => m.month.startsWith(period));
  const sum = useMemo(() => {
    const h: Partial<HoursBreakdown> = {};
    const d: Partial<DaysBreakdown> = {};
    for (const m of monthsOfPeriod) {
      (Object.keys(m.hours) as (keyof HoursBreakdown)[]).forEach((k) => { h[k] = (h[k] || 0) + m.hours[k]; });
      (Object.keys(m.days) as (keyof DaysBreakdown)[]).forEach((k) => { d[k] = (d[k] || 0) + m.days[k]; });
    }
    return { h: h as HoursBreakdown, d: d as DaysBreakdown };
  }, [monthsOfPeriod]);
  const movements = (ledger?.movements || []).filter((m) => m.dateKey.startsWith(period)).slice().reverse();
  const H = (k: keyof HoursBreakdown) => sum.h[k] || 0;
  const D = (k: keyof DaysBreakdown) => sum.d[k] || 0;

  return (
    <div className="space-y-4">
      <div className="bg-surface rounded-xl shadow-sm p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {onBack && (
              <button type="button" onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
                <span className="material-symbols-outlined text-base">arrow_back</span> Todos os funcionários
              </button>
            )}
            <h3 className="font-display text-sm font-bold uppercase tracking-wide text-primary truncate">
              {isManager ? `Banco de horas · ${person.name}` : 'Meu banco de horas'}
            </h3>
            <p className="text-[11px] text-fg-muted">Histórico completo desde o início do registro de ponto.</p>
          </div>
          {onNewEntry && (
            <button type="button" onClick={onNewEntry}
              className="inline-flex items-center gap-1.5 bg-navy hover:bg-navy-3 text-white text-xs font-semibold px-3 py-2.5 rounded-lg min-h-[44px]">
              <span className="material-symbols-outlined text-base">add</span> Lançar
            </button>
          )}
        </div>

        {error && <p className="mt-3 rounded-lg border border-danger/30 bg-red-50 px-3 py-2 text-xs text-danger">{error}</p>}
        {!ledger ? (
          <p className="mt-4 text-xs text-fg-muted">{loading ? 'Carregando o histórico…' : 'Sem dados de ponto.'}</p>
        ) : (
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-navy text-white p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-white/60">{isManager ? 'Saldo de horas' : 'Horas disponíveis'}</p>
              <p className={`font-data-mono text-3xl font-bold ${ledger.hours.balanceMs > 0 ? 'text-emerald-300' : ledger.hours.balanceMs < 0 ? 'text-amber-300' : ''}`}>
                {fmtH(ledger.hours.balanceMs, true)}
              </p>
              <p className="text-[11px] text-white/70">Créditos {fmtH(ledger.hours.creditMs)} · débitos {fmtH(ledger.hours.debtMs)}</p>
              {ledger.hours.nextExpiry && (
                <p className="text-[11px] text-white/70">Vence {fmtH(ledger.hours.nextExpiry.ms)} em {br(ledger.hours.nextExpiry.dateKey)}</p>
              )}
            </div>
            <div className="rounded-xl border border-border p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">Saldo de dias</p>
              <p className={`font-data-mono text-3xl font-bold ${tone(ledger.daysBalance)}`}>{fmtD(ledger.daysBalance, true)}</p>
              <p className="text-[11px] text-fg-secondary">
                Trabalhados {ledger.totals.days.trabalhados} · devidos {ledger.totals.days.devidos} · compensados {ledger.totals.days.compensados}
              </p>
              {ledger.pendencies > 0 && <p className="text-[11px] text-amber-600">{ledger.pendencies} jornada(s) pendente(s) fora do saldo até a regularização.</p>}
            </div>
          </div>
        )}
      </div>

      {ledger && (
        <>
          <div className="bg-surface rounded-xl shadow-sm p-4 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary mr-auto">Período</span>
              <select aria-label="Ano" value={year} onChange={(e) => setYear(e.target.value)} className="border border-border rounded-lg px-2 py-2 text-xs bg-surface text-fg">
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <select aria-label="Mês" value={month} onChange={(e) => setMonth(e.target.value)} className="border border-border rounded-lg px-2 py-2 text-xs bg-surface text-fg">
                <option value="">Ano inteiro</option>
                {MONTHS.map((n, i) => <option key={n} value={pad2(i + 1)}>{n}</option>)}
              </select>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Breakdown title="Horas" rows={[
                ['Previstas', fmtH(H('previstoMs'))],
                ['Trabalhadas', fmtH(H('trabalhadoMs'))],
                ['Extras (crédito)', fmtH(H('extrasMs'))],
                ['Devidas (débito)', fmtH(H('devidasMs'))],
                ['Justificadas (abonadas)', fmtH(H('justificadasMs'))],
                ['Compensadas', fmtH(H('compensadasMs'))],
                ['Descontadas em folha', fmtH(H('descontadasMs'))],
                ['Pagas em folha', fmtH(H('pagasMs'))],
                ['Ajustes', fmtH(H('ajustesMs'), true)],
                ...(H('vencidasMs') ? [['Vencidas (pagar como extra)', fmtH(H('vencidasMs'))] as [string, string]] : []),
                ...(H('acimaLimiteMs') ? [['Acima de 2h/dia (pagar como extra)', fmtH(H('acimaLimiteMs'))] as [string, string]] : []),
              ]} />
              <Breakdown title="Dias" rows={[
                ['Trabalhados', fmtD(D('trabalhados'))],
                ['Devidos (sem registro)', fmtD(D('devidos'))],
                ['Folgas trabalhadas', fmtD(D('folgasTrabalhadas'))],
                ['Justificados', fmtD(D('justificados'))],
                ['Compensados', fmtD(D('compensados'))],
                ['Descontados em folha', fmtD(D('descontados'))],
                ['Pagos em folha', fmtD(D('pagos'))],
                ['Ajustes', fmtD(D('ajustes'), true)],
              ]} />
            </div>

            {!month && monthsOfPeriod.length > 0 && (
              <div className="overflow-x-auto -mx-4 md:mx-0">
                <table className="w-full min-w-[480px] text-xs">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-fg-muted border-b border-border">
                      <th className="py-2 px-4 md:px-2">Mês</th>
                      <th className="py-2 px-2 text-right">Mov. horas</th>
                      <th className="py-2 px-2 text-right">Saldo acumulado</th>
                      <th className="py-2 px-2 text-right">Mov. dias</th>
                      <th className="py-2 px-2 text-right">Saldo de dias</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthsOfPeriod.map((m) => (
                      <tr key={m.month} className="border-b border-border last:border-0 cursor-pointer hover:bg-surface-2" onClick={() => setMonth(m.month.slice(5))}>
                        <td className="py-2 px-4 md:px-2 font-semibold text-fg">{monthName(m.month)}{m.pendencies ? <span className="ml-1 text-amber-600">({m.pendencies} pend.)</span> : null}</td>
                        <td className={`py-2 px-2 text-right font-data-mono ${tone(m.hoursNetMs)}`}>{fmtH(m.hoursNetMs, true)}</td>
                        <td className={`py-2 px-2 text-right font-data-mono font-bold ${tone(m.hoursBalanceMs)}`}>{fmtH(m.hoursBalanceMs, true)}</td>
                        <td className={`py-2 px-2 text-right font-data-mono ${tone(m.daysNet)}`}>{fmtD(m.daysNet, true)}</td>
                        <td className={`py-2 px-2 text-right font-data-mono font-bold ${tone(m.daysBalance)}`}>{fmtD(m.daysBalance, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-surface rounded-xl shadow-sm p-4 md:p-6">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary mb-3">
              Extrato · {month ? monthName(`${year}-${month}`) : year}
            </h4>
            {movements.length === 0 ? <p className="text-xs text-fg-muted">Nenhum movimento no período.</p> : (
              <ul className="divide-y divide-border">
                {movements.map((mv) => <MovementRow key={mv.id} mv={mv} canVoid={isManager} onVoided={onEntriesChanged} />)}
              </ul>
            )}
            <p className="mt-3 text-[10px] text-fg-muted">{DEFAULT_HOUR_BANK_RULE.label}. Dia previsto sem registro conta como dia devido.</p>
          </div>
        </>
      )}
    </div>
  );
};

const Breakdown: React.FC<{ title: string; rows: [string, string][] }> = ({ title, rows }) => (
  <div className="rounded-lg border border-border">
    <p className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-fg-secondary border-b border-border">{title}</p>
    <dl className="divide-y divide-border">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between px-3 py-1.5 text-xs">
          <dt className="text-fg-secondary">{k}</dt><dd className="font-data-mono font-semibold text-fg">{v}</dd>
        </div>
      ))}
    </dl>
  </div>
);

const MovementRow: React.FC<{ mv: LedgerMovement; canVoid: boolean; onVoided: () => void | Promise<void> }> = ({ mv, canVoid, onVoided }) => {
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const e = mv.entry;
  const title = e ? BANK_KIND_INFO[e.kind].label : mv.label;
  const amount = e
    ? `${e.direction === 'CREDITO' ? '+' : e.direction === 'DEBITO' ? '−' : ''}${e.unit === 'HORAS' ? fmtH((e.minutes ?? 0) * 60000) : fmtD(e.days ?? 0)}`
    : mv.days ? fmtD(mv.days, true) : mv.hoursMs ? fmtH(mv.hoursMs, true) : '—';
  // Valor que define a cor (JUSTIFICADA é neutra: abona a data, não move saldo).
  const value = e ? (e.unit === 'HORAS' ? mv.hoursMs : mv.days) : mv.days || mv.hoursMs;

  const doVoid = async () => {
    if (!e || busy) return;
    if (!reason.trim()) { showToast('Informe o motivo da anulação.', 'error'); return; }
    setBusy(true);
    try {
      await voidBankEntry(e.id, reason);
      showToast('Lançamento anulado.', 'success');
      setVoiding(false);
      await onVoided();
    } catch (err: any) {
      showToast(err?.message || 'Não foi possível anular.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`py-2.5 text-xs ${mv.voided ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-fg">
            <span className="font-data-mono text-fg-secondary mr-2">{br(mv.dateKey)}</span>
            <span className={mv.voided ? 'line-through' : ''}>{title}</span>
            {e && <Badge color={mv.voided ? 'slate' : 'blue'} outline>{mv.voided ? 'Anulado' : 'Lançamento'}</Badge>}
          </p>
          {mv.detail && <p className="text-fg-secondary break-words">{mv.detail}</p>}
          {e && <p className="text-fg-muted">por {e.createdByName || '—'}{mv.voided && e.voidReason ? ` · anulado por ${e.voidedByName || '—'}: ${e.voidReason}` : ''}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className={`font-data-mono font-bold ${mv.voided ? 'text-fg-muted' : tone(value)}`}>{amount}</p>
          {e && canVoid && !mv.voided && !voiding && (
            <button type="button" onClick={() => setVoiding(true)} className="mt-1 text-[11px] font-semibold text-fg-muted hover:text-danger">Anular</button>
          )}
        </div>
      </div>
      {voiding && (
        <div className="mt-2 flex flex-col sm:flex-row gap-2">
          <input value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="Motivo da anulação *" className={`${inputCls} text-xs`} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setVoiding(false)} className="min-h-[40px] rounded-lg border border-border px-3 text-xs font-semibold text-fg-secondary">Voltar</button>
            <button type="button" onClick={doVoid} disabled={busy} className="min-h-[40px] rounded-lg bg-danger px-3 text-xs font-semibold text-white disabled:opacity-60">Anular</button>
          </div>
        </div>
      )}
    </li>
  );
};

// ---------------------------------------------------------------------------
// Novo lançamento (gestão)
// ---------------------------------------------------------------------------
const EntryForm: React.FC<{
  employees: { userId?: string; name: string }[];
  initialUserId: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}> = ({ employees, initialUserId, onClose, onSaved }) => {
  const [userId, setUserId] = useState(initialUserId);
  const [kind, setKind] = useState<BankEntryKind>('HORA_EXTRA');
  const [unit, setUnit] = useState<BankUnit>('HORAS');
  const [direction, setDirection] = useState<BankDirection>('CREDITO');
  const [refDate, setRefDate] = useState(todayKey());
  const [hh, setHh] = useState('');
  const [mm, setMm] = useState('');
  const [days, setDays] = useState('1');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = BANK_KIND_INFO[kind];

  const changeKind = (k: BankEntryKind) => {
    setKind(k);
    if (!BANK_KIND_INFO[k].units.includes(unit)) setUnit(BANK_KIND_INFO[k].units[0]);
  };

  const save = async () => {
    if (saving) return;
    const minutes = (Number(hh) || 0) * 60 + (Number(mm) || 0);
    const input = {
      userId, unit, kind, refDate, reason,
      direction: kind === 'AJUSTE' ? direction : info.direction,
      minutes: unit === 'HORAS' ? minutes : undefined,
      days: unit === 'DIAS' ? Number(days.replace(',', '.')) : undefined,
    };
    const invalid = validateBankEntry(input);
    if (invalid) { setError(invalid); return; }
    setSaving(true);
    setError(null);
    try {
      await createBankEntry(input);
      showToast('Lançamento registrado.', 'success');
      await onSaved();
    } catch (err: any) {
      console.error('Banco de horas: falha ao lançar.', err);
      setError(err?.message || 'Não foi possível registrar o lançamento.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-navy/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Novo lançamento">
      <div className="bg-surface w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border border-border shadow-2xl">
        <div className="sticky top-0 bg-surface flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="font-display text-base font-bold text-primary uppercase tracking-wide">Novo lançamento</h3>
          <button onClick={onClose} aria-label="Fechar" className="min-w-[44px] min-h-[44px] text-fg-muted hover:text-fg-secondary font-bold text-xl">✕</button>
        </div>
        <div className="px-5 py-4 space-y-4 text-xs">
          <div>
            <label className={labelCls} htmlFor="hb-user">Funcionário *</label>
            <select id="hb-user" value={userId} onChange={(e) => setUserId(e.target.value)} className={inputCls}>
              <option value="">Selecione…</option>
              {employees.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="hb-kind">Tipo *</label>
            <select id="hb-kind" value={kind} onChange={(e) => changeKind(e.target.value as BankEntryKind)} className={inputCls}>
              {BANK_KINDS.map((k) => <option key={k} value={k}>{BANK_KIND_INFO[k].label}</option>)}
            </select>
            <p className="mt-1 text-[11px] text-fg-muted">{info.help}</p>
          </div>
          {info.units.length > 1 && (
            <div className="flex gap-2" role="radiogroup" aria-label="Unidade">
              {(['HORAS', 'DIAS'] as BankUnit[]).map((u) => (
                <button key={u} type="button" role="radio" aria-checked={unit === u} onClick={() => setUnit(u)}
                  className={`flex-1 min-h-[40px] rounded-lg border text-xs font-semibold ${unit === u ? 'border-primary bg-navy/10 text-primary' : 'border-border text-fg-secondary'}`}>
                  Em {u === 'HORAS' ? 'horas' : 'dias'}
                </button>
              ))}
            </div>
          )}
          {kind === 'AJUSTE' && (
            <div className="flex gap-2" role="radiogroup" aria-label="Crédito ou débito">
              {(['CREDITO', 'DEBITO'] as BankDirection[]).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={direction === d} onClick={() => setDirection(d)}
                  className={`flex-1 min-h-[40px] rounded-lg border text-xs font-semibold ${direction === d ? (d === 'CREDITO' ? 'border-emerald-600 bg-emerald-50 text-emerald-700' : 'border-danger bg-red-50 text-danger') : 'border-border text-fg-secondary'}`}>
                  {d === 'CREDITO' ? 'Crédito (+)' : 'Débito (−)'}
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="hb-date">{unit === 'DIAS' && (kind === 'JUSTIFICADA' || kind === 'COMPENSACAO') ? 'A partir de *' : 'Data *'}</label>
              <input id="hb-date" type="date" value={refDate} onChange={(e) => setRefDate(e.target.value)} className={inputCls} />
            </div>
            {unit === 'HORAS' ? (
              <div>
                <p className={labelCls}>Quantidade *</p>
                <div className="flex items-center gap-1">
                  <input aria-label="Horas" inputMode="numeric" value={hh} onChange={(e) => setHh(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="h" className={`${inputCls} font-data-mono text-center`} />
                  <span className="text-fg-muted">:</span>
                  <input aria-label="Minutos" inputMode="numeric" value={mm} onChange={(e) => setMm(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="min" className={`${inputCls} font-data-mono text-center`} />
                </div>
              </div>
            ) : (
              <div>
                <label className={labelCls} htmlFor="hb-days">Dias *</label>
                <input id="hb-days" type="number" min="0.5" step="0.5" value={days} onChange={(e) => setDays(e.target.value)} className={`${inputCls} font-data-mono`} />
              </div>
            )}
          </div>
          <div>
            <label className={labelCls} htmlFor="hb-reason">Justificativa *</label>
            <textarea id="hb-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls}
              placeholder="Ex.: plantão no sábado autorizado pela gestão" />
          </div>
          {error && <p className="rounded-lg border border-danger/30 bg-red-50 px-3 py-2 text-danger">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="min-h-[44px] flex-1 rounded-lg border border-border text-sm font-semibold text-fg-secondary">Cancelar</button>
            <button type="button" onClick={save} disabled={saving} className="min-h-[44px] flex-1 rounded-lg bg-navy hover:bg-navy-3 text-sm font-semibold text-white disabled:opacity-60">
              {saving ? 'Salvando…' : 'Registrar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
