'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/DataListRow';
import { requestConfirm, showToast } from '@/components/ui/Feedback';
import {
  Absence, AbsenceAttachment, AbsenceClassification, AbsenceEvent, AbsenceInput, AbsenceKind, AbsenceStatus,
  ABSENCE_CLASS_LABEL, ABSENCE_KIND_LABEL, ABSENCE_KINDS, ABSENCE_STATUS_LABEL, ATTACHMENT_ACCEPT,
  MAX_ATTACHMENT_BYTES, PARTIAL_ONLY_KINDS, SUGGESTED_CLASSIFICATION,
  absenceDocUrl, absenceInMonth, absencePeriodLabel, cancelAbsence, createAbsence, fetchAbsenceAttachments,
  fetchAbsenceEvents, reviewAbsence, uploadAbsenceAttachment, validateAbsence,
} from '@/lib/absences';

/**
 * Faltas, Atestados e Justificativas.
 * Colaborador: registra as PRÓPRIAS ocorrências e acompanha o status.
 * Gestão (ADMINISTRATIVO/GESTOR): analisa, classifica, anota, lança direto e
 * consulta o histórico por funcionário. As regras valem também no banco (0124).
 */
export interface AbsencesPanelProps {
  isManager: boolean;
  currentUserId?: string;
  currentUserName: string;
  /** Funcionários do ponto (gestão) — identidade = userId. */
  people: { key: string; userId?: string; name: string }[];
  absences: Absence[];
  onChanged: () => void | Promise<void>;
}

const inputCls = 'w-full border border-border rounded-lg p-2.5 text-sm text-fg bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20';
const labelCls = 'block text-fg-secondary mb-1 font-semibold uppercase text-[11px]';
const STATUS_COLOR: Record<AbsenceStatus, 'amber' | 'emerald' | 'red' | 'slate'> = {
  PENDENTE: 'amber', APROVADA: 'emerald', REPROVADA: 'red', CANCELADA: 'slate',
};
const CLASS_COLOR: Record<AbsenceClassification, 'emerald' | 'red' | 'blue'> = {
  JUSTIFICADA: 'emerald', INJUSTIFICADA: 'red', ABONADA: 'blue',
};
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const monthLabel = (m: string) => { const [y, mm] = m.split('-').map(Number); return `${MONTHS[mm - 1]} de ${y}`; };
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDateTime = (iso?: string) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const errMsg = (err: any, fallback: string) => (typeof err?.message === 'string' && err.message ? err.message : fallback);

type StatusFilter = 'TODOS' | AbsenceStatus;
const FILTER_LABEL: Record<StatusFilter, string> = {
  TODOS: 'Todas', PENDENTE: 'Pendentes', APROVADA: 'Aprovadas', REPROVADA: 'Reprovadas', CANCELADA: 'Canceladas',
};

export const AbsencesPanel: React.FC<AbsencesPanelProps> = ({
  isManager, currentUserId, currentUserName, people, absences, onChanged,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(isManager ? 'PENDENTE' : 'TODOS');
  const [personFilter, setPersonFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  // Colaborador: só as próprias (a RLS já garante; o filtro evita mistura em
  // perfis de gestão que também batem ponto).
  const visible = useMemo(() => absences.filter((a) => isManager || a.userId === currentUserId), [absences, isManager, currentUserId]);
  const pendingCount = visible.filter((a) => a.status === 'PENDENTE').length;
  const filtered = useMemo(() => visible.filter((a) =>
    (statusFilter === 'TODOS' || a.status === statusFilter)
    && (!personFilter || a.userId === personFilter)
    && (!monthFilter || absenceInMonth(a, monthFilter))), [visible, statusFilter, personFilter, monthFilter]);

  // Histórico mensal: agrupado pela competência da data inicial.
  const byMonth = useMemo(() => {
    const map = new Map<string, Absence[]>();
    for (const a of [...filtered].sort((x, y) => y.startDate.localeCompare(x.startDate) || y.createdAt.localeCompare(x.createdAt))) {
      const m = a.startDate.slice(0, 7);
      map.set(m, [...(map.get(m) || []), a]);
    }
    return Array.from(map.entries());
  }, [filtered]);
  const months = useMemo(() => Array.from(new Set(visible.map((a) => a.startDate.slice(0, 7)))).sort().reverse(), [visible]);
  const detail = detailId ? absences.find((a) => a.id === detailId) || null : null;
  const personOptions = people.filter((p) => p.userId);

  return (
    <div className="bg-surface rounded-xl shadow-sm p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-navy/10 text-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-lg">medical_information</span>
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold uppercase tracking-wide text-primary">Faltas, atestados e justificativas</h3>
            <p className="text-[11px] text-fg-muted">
              {isManager
                ? 'Analise as solicitações, classifique e lance ocorrências. Aprovadas entram na folha de ponto.'
                : 'Envie suas ocorrências com comprovante e acompanhe a aprovação.'}
            </p>
          </div>
        </div>
        <button type="button" onClick={() => setFormOpen(true)}
          className="inline-flex items-center gap-1.5 bg-navy hover:bg-navy-3 text-white text-xs font-semibold px-3 py-2.5 rounded-lg min-h-[44px]">
          <span className="material-symbols-outlined text-base">add</span>
          {isManager ? 'Lançar ocorrência' : 'Nova ocorrência'}
        </button>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap gap-2">
        <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Status">
          {(['PENDENTE', 'APROVADA', 'REPROVADA', 'CANCELADA', 'TODOS'] as StatusFilter[]).map((s) => (
            <button key={s} type="button" role="tab" aria-selected={statusFilter === s} onClick={() => setStatusFilter(s)}
              className={`min-h-[36px] whitespace-nowrap rounded-full px-3 text-[11px] font-semibold border ${statusFilter === s ? 'bg-navy text-white border-navy' : 'border-border text-fg-secondary hover:border-primary'}`}>
              {s === 'PENDENTE' ? `Pendentes${pendingCount ? ` (${pendingCount})` : ''}` : FILTER_LABEL[s]}
            </button>
          ))}
        </div>
        {isManager && (
          <select aria-label="Funcionário" value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className="min-w-0 border border-border rounded-lg px-2 py-2 text-xs bg-surface text-fg">
            <option value="">Todos os funcionários</option>
            {personOptions.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
          </select>
        )}
        <select aria-label="Mês" value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} className="min-w-0 border border-border rounded-lg px-2 py-2 text-xs bg-surface text-fg">
          <option value="">Todos os meses</option>
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      </div>

      {byMonth.length === 0 ? (
        <p className="text-xs text-fg-muted py-6 text-center">
          {statusFilter === 'PENDENTE' ? 'Nenhuma ocorrência pendente.' : 'Nenhuma ocorrência encontrada.'}
        </p>
      ) : (
        <div className="space-y-5">
          {byMonth.map(([m, list]) => (
            <section key={m}>
              <h4 className="mb-2 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                <span>{monthLabel(m)}</span>
                <span className="font-semibold normal-case text-fg-muted">{list.length} ocorrência{list.length > 1 ? 's' : ''}</span>
              </h4>
              <ul className="flex flex-col gap-2">
                {list.map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => setDetailId(a.id)}
                      className="w-full text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 border border-border rounded-lg p-3 text-xs hover:border-primary transition-colors">
                      <div className="min-w-0">
                        <p className="font-semibold text-fg">
                          {isManager && <span className="text-fg-secondary">{a.employeeName} · </span>}
                          {ABSENCE_KIND_LABEL[a.kind]} · <span className="font-data-mono">{absencePeriodLabel(a)}</span>
                        </p>
                        <p className="text-fg-secondary truncate">{a.reason}</p>
                        {a.adminNote && <p className="text-fg-muted truncate">Obs. da gestão: {a.adminNote}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {a.classification && <Badge color={CLASS_COLOR[a.classification]} outline>{ABSENCE_CLASS_LABEL[a.classification]}</Badge>}
                        <Badge color={STATUS_COLOR[a.status]}>{ABSENCE_STATUS_LABEL[a.status]}</Badge>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {formOpen && (
        <AbsenceForm
          isManager={isManager}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          people={personOptions}
          onClose={() => setFormOpen(false)}
          onSaved={async () => { setFormOpen(false); await onChanged(); }}
        />
      )}
      {detail && (
        <AbsenceDetail
          absence={detail}
          isManager={isManager}
          isOwner={detail.userId === currentUserId}
          onClose={() => setDetailId(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Formulário (colaborador: solicitação; gestão: lançamento já analisado)
// ---------------------------------------------------------------------------
const AbsenceForm: React.FC<{
  isManager: boolean;
  currentUserId?: string;
  currentUserName: string;
  people: { userId?: string; name: string }[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}> = ({ isManager, currentUserId, currentUserName, people, onClose, onSaved }) => {
  const [userId, setUserId] = useState(isManager ? '' : currentUserId || '');
  const [kind, setKind] = useState<AbsenceKind>('FALTA_JUSTIFICADA');
  const [wholeDay, setWholeDay] = useState(true);
  const [startDate, setStartDate] = useState(todayKey());
  const [endDate, setEndDate] = useState(todayKey());
  const [partialMode, setPartialMode] = useState<'HORARIO' | 'QUANTIDADE'>('HORARIO');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [decision, setDecision] = useState<'APROVADA' | 'REPROVADA'>('APROVADA');
  const [classification, setClassification] = useState<AbsenceClassification>(SUGGESTED_CLASSIFICATION.FALTA_JUSTIFICADA);
  const [adminNote, setAdminNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const partialOnly = PARTIAL_ONLY_KINDS.includes(kind);
  const partial = partialOnly || !wholeDay;
  const qtyMinutes = (() => { const [h, m] = qty.split(':').map(Number); return qty && !Number.isNaN(h) ? h * 60 + (m || 0) : undefined; })();

  const changeKind = (k: AbsenceKind) => {
    setKind(k);
    setClassification(SUGGESTED_CLASSIFICATION[k]);
    if (PARTIAL_ONLY_KINDS.includes(k)) setWholeDay(false);
  };
  const addFiles = (list: FileList | null) => {
    const next = Array.from(list || []);
    const big = next.find((f) => f.size > MAX_ATTACHMENT_BYTES);
    if (big) { setError(`"${big.name}" passa de 10 MB.`); return; }
    setError(null);
    setFiles((prev) => [...prev, ...next].slice(0, 10));
  };

  const save = async () => {
    if (saving) return;
    if (isManager && !userId) { setError('Selecione o funcionário.'); return; }
    const input: AbsenceInput = {
      userId: userId || undefined,
      kind,
      startDate,
      endDate: partial ? startDate : endDate,
      periodKind: partial ? 'PARCIAL' : 'DIA_INTEIRO',
      startTime: partial && partialMode === 'HORARIO' ? startTime : undefined,
      endTime: partial && partialMode === 'HORARIO' ? endTime : undefined,
      minutes: partial && partialMode === 'QUANTIDADE' ? qtyMinutes : undefined,
      reason,
      ...(isManager ? { status: decision, classification: decision === 'APROVADA' ? classification : undefined, adminNote } : {}),
    };
    const invalid = validateAbsence(input);
    if (invalid) { setError(invalid); return; }
    setSaving(true);
    setError(null);
    try {
      const created = await createAbsence(input);
      const failed: string[] = [];
      for (const f of files) {
        try { await uploadAbsenceAttachment(created, f); } catch { failed.push(f.name); }
      }
      if (failed.length) showToast(`Ocorrência registrada, mas não foi possível anexar: ${failed.join(', ')}. Anexe de novo no detalhe.`, 'error');
      else showToast(isManager ? 'Ocorrência lançada.' : 'Ocorrência enviada para aprovação.', 'success');
      await onSaved();
    } catch (err) {
      console.error('Falha ao registrar ocorrência:', err);
      setError(errMsg(err, 'Não foi possível registrar a ocorrência.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={isManager ? 'Lançar ocorrência' : 'Nova ocorrência'} subtitle={isManager ? 'Lançamento direto da gestão' : currentUserName} onClose={onClose}>
      <div className="space-y-4 text-xs">
        {isManager && (
          <div>
            <label className={labelCls} htmlFor="ab-user">Funcionário *</label>
            <select id="ab-user" value={userId} onChange={(e) => setUserId(e.target.value)} className={inputCls}>
              <option value="">Selecione…</option>
              {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className={labelCls} htmlFor="ab-kind">Tipo *</label>
          <select id="ab-kind" value={kind} onChange={(e) => changeKind(e.target.value as AbsenceKind)} className={inputCls}>
            {ABSENCE_KINDS.map((k) => <option key={k} value={k}>{ABSENCE_KIND_LABEL[k]}</option>)}
          </select>
        </div>

        {!partialOnly && (
          <div className="flex gap-2" role="radiogroup" aria-label="Período">
            {[{ v: true, l: 'Dia(s) inteiro(s)' }, { v: false, l: 'Parte do dia' }].map((o) => (
              <button key={o.l} type="button" role="radio" aria-checked={wholeDay === o.v} onClick={() => setWholeDay(o.v)}
                className={`flex-1 min-h-[40px] rounded-lg border text-xs font-semibold ${wholeDay === o.v ? 'border-primary bg-navy/10 text-primary' : 'border-border text-fg-secondary'}`}>
                {o.l}
              </button>
            ))}
          </div>
        )}

        {!partial ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="ab-start">De *</label>
              <input id="ab-start" type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value); }} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ab-end">Até *</label>
              <input id="ab-end" type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} className={inputCls} />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className={labelCls} htmlFor="ab-date">Data *</label>
              <input id="ab-date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} />
            </div>
            <div className="flex gap-2" role="radiogroup" aria-label="Como informar">
              {[{ v: 'HORARIO' as const, l: 'Horário (das/às)' }, { v: 'QUANTIDADE' as const, l: 'Quantidade de horas' }].map((o) => (
                <button key={o.v} type="button" role="radio" aria-checked={partialMode === o.v} onClick={() => setPartialMode(o.v)}
                  className={`flex-1 min-h-[40px] rounded-lg border text-xs font-semibold ${partialMode === o.v ? 'border-primary bg-navy/10 text-primary' : 'border-border text-fg-secondary'}`}>
                  {o.l}
                </button>
              ))}
            </div>
            {partialMode === 'HORARIO' ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls} htmlFor="ab-t1">Das *</label>
                  <input id="ab-t1" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={`${inputCls} font-data-mono`} />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ab-t2">Às *</label>
                  <input id="ab-t2" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={`${inputCls} font-data-mono`} />
                </div>
              </div>
            ) : (
              <div>
                <label className={labelCls} htmlFor="ab-qty">Quantidade (horas:minutos) *</label>
                <input id="ab-qty" type="time" value={qty} onChange={(e) => setQty(e.target.value)} className={`${inputCls} font-data-mono`} />
              </div>
            )}
          </div>
        )}

        <div>
          <label className={labelCls} htmlFor="ab-reason">Motivo / observação *</label>
          <textarea id="ab-reason" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="Ex.: consulta médica, problema no transporte…" className={inputCls} />
        </div>

        <div>
          <label className={labelCls} htmlFor="ab-files">Atestado / comprovantes</label>
          <input id="ab-files" type="file" multiple accept={ATTACHMENT_ACCEPT} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
            className="block w-full text-xs text-fg-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-navy/10 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-primary" />
          <p className="mt-1 text-[11px] text-fg-muted">PDF ou foto, até 10 MB cada.</p>
          {files.length > 0 && (
            <ul className="mt-2 space-y-1">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-2 py-1.5">
                  <span className="truncate text-fg">{f.name}</span>
                  <button type="button" onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))} aria-label={`Remover ${f.name}`}
                    className="text-fg-muted hover:text-danger"><span className="material-symbols-outlined text-base">close</span></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {isManager && (
          <div className="rounded-lg border border-border p-3 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">Decisão da gestão</p>
            <div className="flex gap-2">
              {(['APROVADA', 'REPROVADA'] as const).map((d) => (
                <button key={d} type="button" onClick={() => setDecision(d)}
                  className={`flex-1 min-h-[40px] rounded-lg border text-xs font-semibold ${decision === d ? (d === 'APROVADA' ? 'border-emerald-600 bg-emerald-50 text-emerald-700' : 'border-danger bg-red-50 text-danger') : 'border-border text-fg-secondary'}`}>
                  {d === 'APROVADA' ? 'Aprovada' : 'Reprovada'}
                </button>
              ))}
            </div>
            {decision === 'APROVADA' && <ClassificationPicker value={classification} onChange={setClassification} />}
            <div>
              <label className={labelCls} htmlFor="ab-note">Observação da gestão{decision === 'REPROVADA' ? ' *' : ''}</label>
              <textarea id="ab-note" rows={2} value={adminNote} onChange={(e) => setAdminNote(e.target.value)} className={inputCls} />
            </div>
          </div>
        )}

        {error && <p className="rounded-lg border border-danger/30 bg-red-50 px-3 py-2 text-danger">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="min-h-[44px] flex-1 rounded-lg border border-border text-sm font-semibold text-fg-secondary">Cancelar</button>
          <button type="button" onClick={save} disabled={saving}
            className="min-h-[44px] flex-1 rounded-lg bg-navy hover:bg-navy-3 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? 'Enviando…' : isManager ? 'Lançar' : 'Enviar para aprovação'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

const ClassificationPicker: React.FC<{ value: AbsenceClassification; onChange: (v: AbsenceClassification) => void }> = ({ value, onChange }) => (
  <div>
    <p className={labelCls}>Classificação *</p>
    <div className="grid grid-cols-3 gap-2">
      {(['JUSTIFICADA', 'INJUSTIFICADA', 'ABONADA'] as AbsenceClassification[]).map((c) => (
        <button key={c} type="button" onClick={() => onChange(c)} aria-pressed={value === c}
          className={`min-h-[40px] rounded-lg border px-1 text-[11px] font-semibold ${value === c ? 'border-primary bg-navy/10 text-primary' : 'border-border text-fg-secondary'}`}>
          {c === 'ABONADA' ? 'Abonada' : ABSENCE_CLASS_LABEL[c]}
        </button>
      ))}
    </div>
    <p className="mt-1 text-[11px] text-fg-muted">
      {value === 'INJUSTIFICADA'
        ? 'Aparece na folha; as horas previstas continuam devidas.'
        : 'Aparece na folha e as horas do período deixam de ser cobradas (abono).'}
    </p>
  </div>
);

// ---------------------------------------------------------------------------
// Detalhe: documentos, histórico e ações
// ---------------------------------------------------------------------------
const AbsenceDetail: React.FC<{
  absence: Absence;
  isManager: boolean;
  isOwner: boolean;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
}> = ({ absence: a, isManager, isOwner, onClose, onChanged }) => {
  const [attachments, setAttachments] = useState<AbsenceAttachment[] | null>(null);
  const [events, setEvents] = useState<AbsenceEvent[]>([]);
  const [classification, setClassification] = useState<AbsenceClassification>(a.classification || SUGGESTED_CLASSIFICATION[a.kind]);
  const [note, setNote] = useState(a.adminNote || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const [att, ev] = await Promise.all([fetchAbsenceAttachments([a.id]), fetchAbsenceEvents(a.id)]);
      setAttachments(att);
      setEvents(ev);
    } catch (err) {
      console.warn('Ocorrência: falha ao carregar anexos/histórico.', err);
      setAttachments([]);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [a.id, a.status, a.classification, a.adminNote]);

  const canAttach = a.status !== 'CANCELADA' && (isManager || (isOwner && a.status === 'PENDENTE'));
  const canCancel = a.status !== 'CANCELADA' && (isManager || (isOwner && a.status === 'PENDENTE'));

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      showToast(ok, 'success');
      await onChanged();
      await load();
    } catch (err) {
      console.error('Ocorrência: falha na ação.', err);
      setError(errMsg(err, 'Não foi possível concluir a ação.'));
    } finally {
      setBusy(false);
    }
  };

  const openDoc = async (path: string) => {
    try { window.open(await absenceDocUrl(path), '_blank', 'noopener'); }
    catch { showToast('Não foi possível abrir o documento.', 'error'); }
  };
  const attach = (list: FileList | null) => {
    const files = Array.from(list || []);
    if (!files.length) return;
    void run(async () => { for (const f of files) await uploadAbsenceAttachment(a, f); }, 'Documento anexado.');
  };
  const doCancel = async () => {
    if (!await requestConfirm(isManager ? 'Cancelar esta ocorrência? Ela deixa de valer na folha (o registro fica no histórico).' : 'Cancelar esta solicitação?')) return;
    void run(() => cancelAbsence(a.id), 'Ocorrência cancelada.');
  };

  return (
    <Modal title={ABSENCE_KIND_LABEL[a.kind]} subtitle={`${a.employeeName} · ${absencePeriodLabel(a)}`} onClose={onClose}>
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <Badge color={STATUS_COLOR[a.status]}>{ABSENCE_STATUS_LABEL[a.status]}</Badge>
          {a.classification && <Badge color={CLASS_COLOR[a.classification]} outline>{ABSENCE_CLASS_LABEL[a.classification]}</Badge>}
          {a.origin === 'ADMINISTRATIVO' && <Badge color="slate" outline>Lançada pela gestão</Badge>}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
          <div><dt className="text-fg-muted">Período</dt><dd className="font-data-mono text-fg">{absencePeriodLabel(a)}</dd></div>
          <div><dt className="text-fg-muted">Registrada por</dt><dd className="text-fg">{a.createdByName || a.employeeName} · {fmtDateTime(a.createdAt)}</dd></div>
          <div className="sm:col-span-2"><dt className="text-fg-muted">Motivo</dt><dd className="text-fg whitespace-pre-wrap break-words">{a.reason}</dd></div>
          {a.reviewedAt && (
            <div className="sm:col-span-2"><dt className="text-fg-muted">Análise</dt>
              <dd className="text-fg">{a.reviewedByName} · {fmtDateTime(a.reviewedAt)}{a.adminNote ? ` — ${a.adminNote}` : ''}</dd></div>
          )}
        </dl>

        <div>
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-fg-secondary">Documentos</p>
          {attachments == null ? <p className="text-fg-muted">Carregando…</p>
            : attachments.length === 0 ? <p className="text-fg-muted">Nenhum documento anexado.</p>
            : (
              <ul className="space-y-1">
                {attachments.map((f) => (
                  <li key={f.id}>
                    <button type="button" onClick={() => openDoc(f.storagePath)}
                      className="flex w-full items-center gap-2 rounded-lg bg-surface-2 px-2 py-2 text-left hover:text-primary">
                      <span className="material-symbols-outlined text-base">{f.mimeType === 'application/pdf' ? 'picture_as_pdf' : 'image'}</span>
                      <span className="truncate">{f.fileName}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          {canAttach && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
              <span className="material-symbols-outlined text-base">attach_file</span> Anexar documento
              <input type="file" multiple accept={ATTACHMENT_ACCEPT} className="sr-only" onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
            </label>
          )}
        </div>

        {isManager && a.status !== 'CANCELADA' && (
          <div className="rounded-lg border border-border p-3 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
              {a.status === 'PENDENTE' ? 'Analisar' : 'Revisar análise'}
            </p>
            <ClassificationPicker value={classification} onChange={setClassification} />
            <div>
              <label className={labelCls} htmlFor="rv-note">Observação (obrigatória para reprovar)</label>
              <textarea id="rv-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={busy}
                onClick={() => {
                  if (!note.trim()) { setError('Informe o motivo da reprovação.'); return; }
                  void run(() => reviewAbsence(a.id, 'REPROVADA', undefined, note), 'Ocorrência reprovada.');
                }}
                className="min-h-[44px] flex-1 rounded-lg border border-danger text-sm font-semibold text-danger hover:bg-red-50 disabled:opacity-60">
                Reprovar
              </button>
              <button type="button" disabled={busy}
                onClick={() => void run(() => reviewAbsence(a.id, 'APROVADA', classification, note), 'Ocorrência aprovada.')}
                className="min-h-[44px] flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-sm font-semibold text-white disabled:opacity-60">
                {a.status === 'APROVADA' ? 'Salvar' : 'Aprovar'}
              </button>
            </div>
          </div>
        )}

        {events.length > 0 && (
          <div>
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-fg-secondary">Histórico</p>
            <ol className="space-y-1.5 border-l border-border pl-3">
              {events.map((e) => (
                <li key={e.id} className="text-fg-secondary">
                  <span className="font-semibold text-fg">{e.action === 'CRIADA' ? 'Enviada' : e.action === 'REVISADA' ? 'Análise revisada' : ABSENCE_STATUS_LABEL[e.status]}</span>
                  {e.classification && ` · ${ABSENCE_CLASS_LABEL[e.classification]}`}
                  {' · '}{e.actorName || '—'} · {fmtDateTime(e.createdAt)}
                  {e.note && e.action !== 'CRIADA' && <span className="block text-fg-muted">{e.note}</span>}
                </li>
              ))}
            </ol>
          </div>
        )}

        {error && <p className="rounded-lg border border-danger/30 bg-red-50 px-3 py-2 text-danger">{error}</p>}
        {canCancel && (
          <button type="button" onClick={doCancel} disabled={busy}
            className="w-full min-h-[40px] rounded-lg border border-border text-xs font-semibold text-fg-secondary hover:border-danger hover:text-danger disabled:opacity-60">
            {isOwner && !isManager ? 'Cancelar solicitação' : 'Cancelar ocorrência'}
          </button>
        )}
      </div>
    </Modal>
  );
};

const Modal: React.FC<{ title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }> = ({ title, subtitle, onClose, children }) => (
  <div className="fixed inset-0 z-50 bg-navy/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
    <div className="bg-surface w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border border-border shadow-2xl">
      <div className="sticky top-0 z-10 bg-surface flex items-center justify-between px-5 py-4 border-b border-border">
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold text-primary uppercase tracking-wide truncate">{title}</h3>
          {subtitle && <p className="text-[11px] text-fg-secondary truncate">{subtitle}</p>}
        </div>
        <button onClick={onClose} aria-label="Fechar" className="min-w-[44px] min-h-[44px] text-fg-muted hover:text-fg-secondary font-bold text-xl">✕</button>
      </div>
      <div className="px-5 py-4">{children}</div>
    </div>
  </div>
);
