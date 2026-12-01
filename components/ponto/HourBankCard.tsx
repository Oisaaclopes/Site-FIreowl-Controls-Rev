'use client';

import React, { useState } from 'react';
import type { HourBankResult } from '@/lib/hourBank';
import { DEFAULT_HOUR_BANK_RULE } from '@/lib/workRules';

/** Card do banco de horas do colaborador (CLT — lib/hourBank). */
const pad2 = (n: number) => String(n).padStart(2, '0');
const fmt = (ms: number, signed = false) => {
  const sign = ms < 0 ? '−' : signed && ms > 0 ? '+' : '';
  const min = Math.round(Math.abs(ms) / 60000);
  return `${sign}${Math.floor(min / 60)}h${pad2(min % 60)}`;
};
const br = (k: string) => k.split('-').reverse().join('/');
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthShort = (m: string) => { const [y, mm] = m.split('-').map(Number); return `${MONTHS[mm - 1]}/${String(y).slice(2)}`; };

export const HourBankCard: React.FC<{ bank: HourBankResult; loading?: boolean; id?: string }> = ({ bank, loading, id }) => {
  const [open, setOpen] = useState(false);
  const zero = Math.round(bank.balanceMs / 60000) === 0;
  const positive = bank.balanceMs > 0;
  const rule = DEFAULT_HOUR_BANK_RULE;

  return (
    <div id={id} className="bg-navy text-white rounded-xl shadow-sm p-5">
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[10px] font-bold text-white/60 uppercase tracking-wider">Banco de horas</h4>
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white/70">CLT art. 59</span>
      </div>
      <p className={`font-data-mono text-3xl font-bold mt-1 ${zero ? 'text-white' : positive ? 'text-emerald-300' : 'text-amber-300'}`}>
        {loading ? '…' : fmt(bank.balanceMs, true)}
      </p>
      <p className="text-[11px] text-white/70">
        {loading ? 'Calculando o acumulado…' : zero ? 'Banco zerado' : positive ? 'Horas a seu favor (para compensar)' : 'Horas a compensar com a empresa'}
      </p>

      {!loading && (<>
      <dl className="mt-3 space-y-1.5 text-[11px]">
        <div className="flex justify-between"><dt className="text-white/60">Créditos</dt><dd className="font-data-mono font-bold">{fmt(bank.creditMs)}</dd></div>
        <div className="flex justify-between"><dt className="text-white/60">Débitos</dt><dd className="font-data-mono font-bold">{bank.debtMs ? fmt(-bank.debtMs) : '0h00'}</dd></div>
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
        {bank.overLimitMs > 0 && (
          <div className="flex justify-between gap-2">
            <dt className="text-white/60">Acima de 2h/dia (pagar como extra)</dt>
            <dd className="font-data-mono font-bold text-amber-300">{fmt(bank.overLimitMs)}</dd>
          </div>
        )}
      </dl>

      {bank.months.length > 0 && (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
            className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-white/80 hover:text-white">
            <span className="material-symbols-outlined text-base">{open ? 'expand_less' : 'expand_more'}</span>
            Movimento por mês
          </button>
          {open && (
            <ul className="mt-1 space-y-1 text-[11px]">
              {bank.months.map((m) => (
                <li key={m.month} className="flex justify-between">
                  <span className="text-white/60 capitalize">{monthShort(m.month)}</span>
                  <span className={`font-data-mono font-bold ${m.netMs > 0 ? 'text-emerald-300' : m.netMs < 0 ? 'text-amber-300' : ''}`}>{fmt(m.netMs, true)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      </>)}

      <p className="text-[9px] leading-snug text-white/50 mt-3">
        Acumulado dos últimos {rule.compensationMonths} meses: variações de até {rule.dailyToleranceMinutes} min/dia não contam (art. 58 §1º);
        até {rule.dailyExtraLimitMinutes / 60}h extras por dia (art. 59); cada crédito deve ser compensado em até {rule.compensationMonths} meses,
        senão é pago como hora extra (art. 59 §§3º e 5º). Faltas e atestados aprovados já abatidos; jornadas pendentes só entram após a regularização.
      </p>
    </div>
  );
};
