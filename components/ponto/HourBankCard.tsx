'use client';

import React from 'react';
import type { EmployeeLedger } from '@/lib/hourLedger';
import { DEFAULT_HOUR_BANK_RULE } from '@/lib/workRules';

/** Card do banco de horas e dias do colaborador (mesmo motor do extrato —
 *  lib/hourLedger, histórico completo). */
const pad2 = (n: number) => String(n).padStart(2, '0');
const fmt = (ms: number, signed = false) => {
  const sign = ms < 0 ? '−' : signed && ms > 0 ? '+' : '';
  const min = Math.round(Math.abs(ms) / 60000);
  return `${sign}${Math.floor(min / 60)}h${pad2(min % 60)}`;
};
const fmtD = (d: number) => {
  const sign = d < 0 ? '−' : d > 0 ? '+' : '';
  const v = Math.abs(d);
  return `${sign}${Number.isInteger(v) ? v : v.toFixed(1).replace('.', ',')} ${v === 1 ? 'dia' : 'dias'}`;
};
const br = (k: string) => k.split('-').reverse().join('/');

export const HourBankCard: React.FC<{
  ledger: EmployeeLedger | null;
  loading?: boolean;
  id?: string;
  /** Abre o extrato completo. */
  onOpen?: () => void;
}> = ({ ledger, loading, id, onOpen }) => {
  const bank = ledger?.hours;
  const zero = !bank || Math.round(bank.balanceMs / 60000) === 0;
  const positive = !!bank && bank.balanceMs > 0;
  const rule = DEFAULT_HOUR_BANK_RULE;

  return (
    <div id={id} className="bg-navy text-white rounded-xl shadow-sm p-5">
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[10px] font-bold text-white/60 uppercase tracking-wider">Banco de horas</h4>
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white/70">CLT art. 59</span>
      </div>
      <p className={`font-data-mono text-3xl font-bold mt-1 ${zero ? 'text-white' : positive ? 'text-emerald-300' : 'text-amber-300'}`}>
        {bank ? fmt(bank.balanceMs, true) : loading ? '…' : '—'}
      </p>
      <p className="text-[11px] text-white/70">
        {!bank ? (loading ? 'Calculando o acumulado…' : 'Sem dados de ponto') : zero ? 'Banco zerado' : positive ? 'Horas disponíveis (a seu favor)' : 'Horas a compensar com a empresa'}
      </p>

      {bank && ledger && (
        <dl className="mt-3 space-y-1.5 text-[11px]">
          <div className="flex justify-between"><dt className="text-white/60">Saldo de dias</dt><dd className="font-data-mono font-bold">{fmtD(ledger.daysBalance)}</dd></div>
          <div className="flex justify-between"><dt className="text-white/60">Créditos · débitos</dt><dd className="font-data-mono font-bold">{fmt(bank.creditMs)} · {fmt(bank.debtMs)}</dd></div>
          {bank.nextExpiry && (
            <div className="flex justify-between gap-2">
              <dt className="text-white/60">Próximo vencimento</dt>
              <dd className={`font-data-mono font-bold ${bank.expiringSoonMs ? 'text-amber-300' : ''}`}>{fmt(bank.nextExpiry.ms)} em {br(bank.nextExpiry.dateKey)}</dd>
            </div>
          )}
          {bank.expiredMs > 0 && (
            <div className="flex justify-between gap-2">
              <dt className="text-white/60">Vencidas (pagar como extra)</dt>
              <dd className="font-data-mono font-bold text-amber-300">{fmt(bank.expiredMs)}</dd>
            </div>
          )}
          {ledger.pendencies > 0 && (
            <div className="flex justify-between gap-2">
              <dt className="text-white/60">Jornadas pendentes (fora do saldo)</dt>
              <dd className="font-data-mono font-bold text-amber-300">{ledger.pendencies}</dd>
            </div>
          )}
        </dl>
      )}

      {onOpen && (
        <button type="button" onClick={onOpen}
          className="mt-3 w-full min-h-[40px] rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold">
          Ver extrato completo
        </button>
      )}

      <p className="text-[9px] leading-snug text-white/50 mt-3">
        Acumulado de todo o histórico: variações de até {rule.dailyToleranceMinutes} min/dia não contam (art. 58 §1º);
        até {rule.dailyExtraLimitMinutes / 60}h extras por dia (art. 59); cada crédito deve ser compensado em até {rule.compensationMonths} meses,
        senão é pago como hora extra (art. 59 §§3º e 5º). Dia previsto sem registro conta como dia devido.
      </p>
    </div>
  );
};
