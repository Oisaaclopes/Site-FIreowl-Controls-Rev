// Banco de horas CUMULATIVO conforme a CLT — fonte única (card do Meu Ponto).
//
// Entrada: o saldo de cada DIA de competência, vindo das MESMAS linhas da Folha
// (lib/timesheet): jornadas completas (trabalhado − previsto) e dias previstos
// sem registro (−previsto). Faltas/atestados aprovados já chegam abonados no
// previsto. Jornadas pendentes (incompletas, em andamento…) não entram até
// serem regularizadas — nunca se presume horário.
//
// Regras (lib/workRules → DEFAULT_HOUR_BANK_RULE):
//   1. Tolerância diária (art. 58 §1º): |diferença do dia| ≤ 10 min → 0.
//   2. Limite diário de horas suplementares (art. 59): crédito do dia ≤ 2h;
//      o excedente fica fora do banco, apontado para pagamento como extra.
//   3. Compensação por ordem de antiguidade (FIFO): débito consome o crédito
//      mais antigo ainda válido; crédito novo quita primeiro um débito aberto.
//   4. Prazo (art. 59 §§3º e 5º): crédito não compensado em N meses VENCE —
//      sai do saldo e é apontado para pagamento como hora extra.

import { DEFAULT_HOUR_BANK_RULE, HourBankRule } from './workRules';

export interface DayBalance {
  dateKey: string; // YYYY-MM-DD
  balanceMs: number;
}

export interface HourBankCredit {
  dateKey: string;
  remainingMs: number;
  expiresKey: string; // último dia em que ainda pode ser compensado
}

export interface HourBankResult {
  /** Saldo do banco: créditos válidos − débito em aberto. */
  balanceMs: number;
  creditMs: number;
  debtMs: number;
  /** Créditos vencidos sem compensação — pagar como hora extra (art. 59 §3º). */
  expiredMs: number;
  /** Excedente acima do limite diário — pagar como hora extra (art. 59). */
  overLimitMs: number;
  /** Créditos que vencem nos próximos `soonDays` dias. */
  expiringSoonMs: number;
  /** Próximo vencimento de crédito. */
  nextExpiry?: { dateKey: string; ms: number };
  /** Saldo líquido por mês (após tolerância e limite), mais recente por último. */
  months: { month: string; netMs: number }[];
  /** Créditos válidos remanescentes (mais antigos primeiro). */
  credits: HourBankCredit[];
  /** Dias zerados pela tolerância. */
  toleratedDays: number;
}

const MIN = 60000;
const pad2 = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Último dia do prazo: mesma data N meses depois, menos 1 dia (dia 31 → último do mês). */
export function addMonthsKey(dateKey: string, months: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const lastDay = new Date(y, m - 1 + months + 1, 0).getDate();
  const target = new Date(y, m - 1 + months, Math.min(d, lastDay));
  return keyOf(new Date(target.getFullYear(), target.getMonth(), target.getDate() - 1));
}

export function computeHourBank(
  days: DayBalance[],
  todayKey: string,
  rule: HourBankRule = DEFAULT_HOUR_BANK_RULE,
  soonDays = 30,
): HourBankResult {
  const tolerance = rule.dailyToleranceMinutes * MIN;
  const limit = rule.dailyExtraLimitMinutes * MIN;
  const credits: HourBankCredit[] = [];
  let debt = 0;
  let expired = 0;
  let overLimit = 0;
  let tolerated = 0;
  const monthNet = new Map<string, number>();

  // Agrega por dia (várias jornadas no mesmo dia de competência).
  const byDay = new Map<string, number>();
  for (const d of days) byDay.set(d.dateKey, (byDay.get(d.dateKey) || 0) + d.balanceMs);

  const expireUntil = (dayKey: string) => {
    for (let i = credits.length - 1; i >= 0; i--) {
      if (credits[i].expiresKey < dayKey) {
        expired += credits[i].remainingMs;
        credits.splice(i, 1);
      }
    }
  };

  for (const dateKey of Array.from(byDay.keys()).sort()) {
    if (dateKey > todayKey) continue;
    expireUntil(dateKey);
    let net = byDay.get(dateKey)!;
    if (Math.abs(net) <= tolerance) {
      if (net !== 0) tolerated++;
      net = 0;
    }
    if (net > limit) {
      overLimit += net - limit;
      net = limit;
    }
    monthNet.set(dateKey.slice(0, 7), (monthNet.get(dateKey.slice(0, 7)) || 0) + net);

    if (net > 0) {
      const pay = Math.min(net, debt); // crédito novo quita primeiro o débito
      debt -= pay;
      net -= pay;
      if (net > 0) credits.push({ dateKey, remainingMs: net, expiresKey: addMonthsKey(dateKey, rule.compensationMonths) });
    } else if (net < 0) {
      let need = -net;
      for (const c of credits) { // FIFO: o mais antigo primeiro
        if (!need) break;
        const use = Math.min(c.remainingMs, need);
        c.remainingMs -= use;
        need -= use;
      }
      for (let i = credits.length - 1; i >= 0; i--) if (credits[i].remainingMs <= 0) credits.splice(i, 1);
      debt += need;
    }
  }
  expireUntil(todayKey);

  const creditMs = credits.reduce((a, c) => a + c.remainingMs, 0);
  const [ty, tm, td] = todayKey.split('-').map(Number);
  const soonKey = keyOf(new Date(ty, tm - 1, td + soonDays));
  const soon = credits.filter((c) => c.expiresKey <= soonKey);
  const first = credits[0];
  return {
    balanceMs: creditMs - debt,
    creditMs,
    debtMs: debt,
    expiredMs: expired,
    overLimitMs: overLimit,
    expiringSoonMs: soon.reduce((a, c) => a + c.remainingMs, 0),
    nextExpiry: first ? { dateKey: first.expiresKey, ms: credits.filter((c) => c.expiresKey === first.expiresKey).reduce((a, c) => a + c.remainingMs, 0) } : undefined,
    months: Array.from(monthNet.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([month, netMs]) => ({ month, netMs })),
    credits,
    toleratedDays: tolerated,
  };
}

/** Competências (YYYY-MM) que o banco precisa: prazo de compensação + mês atual. */
export function hourBankMonths(todayKey: string, rule: HourBankRule = DEFAULT_HOUR_BANK_RULE): string[] {
  const [y, m] = todayKey.split('-').map(Number);
  return Array.from({ length: rule.compensationMonths + 1 }, (_, i) => {
    const d = new Date(y, m - 1 - rule.compensationMonths + i, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  });
}
