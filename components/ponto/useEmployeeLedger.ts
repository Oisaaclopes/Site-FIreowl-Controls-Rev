'use client';

import { useEffect, useMemo, useState } from 'react';
import { buildEmployeeLedger, EmployeeLedger } from '@/lib/hourLedger';
import { isSupabaseConfigured } from '@/lib/inventory';
import { buildPersonContext, PersonRef, PontoDayData } from '@/lib/pontoContext';
import type { WorkSchedule } from '@/lib/schedule';
import { dateKeyOf } from '@/lib/timecard';
import { fetchFirstPunchAt, fetchUserPunches } from '@/lib/timepunch';
import { buildTimesheetRows, monthDateKeys, resolveTrackingStartKey } from '@/lib/timesheet';
import type { TimePunch } from '@/lib/types';

/** Competências YYYY-MM de `from` até `to` (inclusive). */
export function monthsBetween(fromKey: string, toKey: string): string[] {
  const out: string[] = [];
  let [y, m] = fromKey.split('-').map(Number);
  const [ty, tm] = toKey.split('-').map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 600) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/**
 * Extrato do banco de horas e dias de UM funcionário, sobre o histórico
 * COMPLETO (desde a 1ª batida). As batidas vêm do servidor filtradas pelo
 * user_id; a mesma regra da Folha (lib/pontoContext + lib/timesheet) gera as
 * linhas, e lib/hourLedger produz saldos, categorias e movimentos.
 */
export function useEmployeeLedger(
  person: PersonRef | null,
  schedule: WorkSchedule,
  data: PontoDayData,
  reloadKey = 0,
  /** Batidas já em memória (janela recente, atualizada em tempo real): unidas
   *  ao histórico para a batida nova aparecer sem recarregar tudo. */
  livePunches?: TimePunch[],
): { ledger: EmployeeLedger | null; loading: boolean; error: string | null } {
  const userId = person?.userId;
  const [punches, setPunches] = useState<TimePunch[] | null>(null);
  const [firstAt, setFirstAt] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!userId || !isSupabaseConfigured()) { setPunches(null); return; }
    let active = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const first = await fetchFirstPunchAt(userId);
        const from = first != null ? new Date(new Date(first).getFullYear(), new Date(first).getMonth(), 0).getTime() : Date.now() - 31 * 864e5;
        const rows = await fetchUserPunches(userId, from);
        if (!active) return;
        setFirstAt(first);
        setPunches(rows);
      } catch (err: any) {
        console.warn('Banco de horas: falha ao carregar o histórico.', err);
        if (active) setError(err?.message || 'Não foi possível carregar o histórico.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [userId, reloadKey]);

  // Recalcula a cada minuto inteiro (o "hoje" muda pouco).
  const [minuteTick, setMinuteTick] = useState(() => Math.floor(Date.now() / 60000));
  useEffect(() => {
    const id = setInterval(() => setMinuteTick(Math.floor(Date.now() / 60000)), 60000);
    return () => clearInterval(id);
  }, []);

  // Histórico do servidor + batidas recentes em memória (mesmo id = mesma batida;
  // a versão em memória vence por ser a mais nova). Pendentes de envio entram.
  const merged = useMemo(() => {
    if (!punches) return null;
    const live = (livePunches || []).filter((p) => p.at != null
      && (person?.userId ? p.userId === person.userId : p.employeeName === person?.name));
    if (!live.length) return punches;
    const byId = new Map(punches.map((p) => [p.id, p]));
    // A janela em memória é a verdade para o período que ela cobre.
    const liveFrom = Math.min(...live.map((p) => p.at!));
    for (const [id, p] of byId) if ((p.at ?? 0) >= liveFrom) byId.delete(id);
    for (const p of live) byId.set(p.id, p);
    return Array.from(byId.values());
  }, [punches, livePunches, person]);

  const ledger = useMemo(() => {
    const punches = merged;
    if (!person || !punches) return null;
    const nowMs = minuteTick * 60000;
    const todayKey = dateKeyOf(nowMs);
    const ctx = buildPersonContext(person, schedule, data);
    const trackingStartKey = resolveTrackingStartKey(firstAt, punches);
    const startKey = trackingStartKey ?? todayKey;
    const rows = monthsBetween(startKey.slice(0, 7), todayKey.slice(0, 7)).flatMap((monthKey) =>
      monthDateKeys(monthKey).length ? buildTimesheetRows(punches, {
        monthKey, nowMs, trackingStartKey,
        expectedMsForDate: ctx.expectedMsForDate,
        occurrences: ctx.occurrencesForMonth(monthKey),
      }) : []);
    const mine = data.bankEntries.filter((e) => (person.userId ? e.userId === person.userId : e.employeeName === person.name));
    return buildEmployeeLedger(rows, mine, ctx.bankEffects, todayKey);
  }, [person, merged, firstAt, schedule, data, minuteTick]);

  return { ledger, loading: loading && !ledger, error };
}
