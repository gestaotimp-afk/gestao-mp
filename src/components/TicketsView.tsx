import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CheckCircle2,
  Clock,
  LifeBuoy,
  MessageCircle,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildTicketOsCodeMap,
  fetchTicketAttachments,
  getTiAdminsWhatsappLinks,
  subscribeTicketMessages,
  TI_WHATSAPP_CONTACTS,
  type TicketStatus,
  type TicketUrgency,
  type TiTicket,
  type TiTicketAdminMessageInput,
  type TiTicketAttachment,
  type TiTicketMessage,
} from '../services/tiTicketsService';

interface TicketsViewProps {
  tickets: TiTicket[];
  focusSignal?: {
    unit: 'JAG' | 'LIM';
    status?: TicketStatus;
    nonce: number;
  } | null;
  onUpdateTicketStatus: (
    ticketId: string,
    status: TicketStatus,
    assignedTo?: string,
    resolution?: string,
    internalReport?: string
  ) => Promise<void>;
  onSendAdminMessage: (
    ticketId: string,
    input: TiTicketAdminMessageInput
  ) => Promise<TiTicketMessage>;
  onDeleteTicket: (ticketId: string) => Promise<void>;
  onDeleteAllTickets?: () => Promise<void>;
  onRefreshFromServer?: () => Promise<void>;
}

type ActiveTicketTab =
  | 'em_atendimento'
  | 'aguardando_usuario'
  | 'resolvido'
  | 'cancelado';

const URGENCY_LABELS: Record<TicketUrgency, string> = {
  baixa: 'Baixa (Verde)',
  media: 'Média (Amarela)',
  alta: 'Alta (Laranja)',
  critica: 'Crítica (Vermelha)',
};

const URGENCY_TEXT_CLASS: Record<TicketUrgency, string> = {
  baixa: 'text-emerald-700 dark:text-emerald-400',
  media: 'text-amber-700 dark:text-amber-400',
  alta: 'text-orange-700 dark:text-orange-400',
  critica: 'text-rose-700 dark:text-rose-400',
};

const URGENCY_DOT_CLASS: Record<TicketUrgency, string> = {
  baixa: 'bg-emerald-500 dark:bg-emerald-400',
  media: 'bg-amber-500 dark:bg-amber-400',
  alta: 'bg-orange-500 dark:bg-orange-400',
  critica: 'bg-rose-500',
};

const STATUS_LABELS: Record<TicketStatus, string> = {
  aberto: 'Andamento',
  em_atendimento: 'Andamento',
  aguardando_usuario: 'Aguardando Outros Setores',
  resolvido: 'Finalizado',
  cancelado: 'Cancelado',
};

const STATUS_TEXT_CLASS: Record<TicketStatus, string> = {
  aberto: 'text-sky-700 dark:text-sky-300',
  em_atendimento: 'text-sky-700 dark:text-sky-300',
  aguardando_usuario: 'text-orange-700 dark:text-orange-300',
  resolvido: 'text-emerald-700 dark:text-emerald-400',
  cancelado: 'text-slate-500',
};

const WORKFLOW_TABS: Array<{ id: ActiveTicketTab; label: string }> = [
  { id: 'em_atendimento', label: 'Andamento' },
  { id: 'aguardando_usuario', label: 'Aguardando Outros Setores' },
  { id: 'resolvido', label: 'Finalizado' },
];

const UNIT_OPTIONS: Array<{ id: 'ALL' | 'JAG' | 'LIM'; label: string }> = [
  { id: 'ALL', label: 'Todas as Fazendas' },
  { id: 'JAG', label: 'Fazenda de Jaguaruana' },
  { id: 'LIM', label: 'Fazenda de Limoeiro' },
];

const TI_TECHNICIANS = TI_WHATSAPP_CONTACTS.map((c) => c.name);

function formatUnitLabel(unit: TiTicket['unit']): string {
  if (unit === 'JAG') return 'Fazenda de Jaguaruana';
  if (unit === 'LIM') return 'Fazenda de Limoeiro';
  return 'Jaguaruana e Limoeiro';
}

function formatTimestamp(ts?: { toDate?: () => Date } | null): string {
  if (!ts?.toDate) return 'Agora';
  try {
    return ts.toDate().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getComposePlaceholder(status: TicketStatus): string {
  if (status === 'em_atendimento') {
    return 'Escreva para o colaborador informando como está o atendimento...';
  }
  if (status === 'aguardando_usuario') {
    return 'Informe ao colaborador qual setor ou pendência está sendo aguardada...';
  }
  return 'Envie uma mensagem ou orientação final para o aplicativo do colaborador...';
}

export function TicketsView({
  tickets,
  focusSignal,
  onUpdateTicketStatus,
  onSendAdminMessage,
  onDeleteTicket,
  onDeleteAllTickets,
  onRefreshFromServer,
}: TicketsViewProps) {
  const [statusFilter, setStatusFilter] =
    useState<ActiveTicketTab>('em_atendimento');
  const [unitFilter, setUnitFilter] = useState<'ALL' | 'JAG' | 'LIM'>('ALL');
  const [confirmActionId, setConfirmActionId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [refreshingServer, setRefreshingServer] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);

  // Modal: Aguardando Outros Setores (explicar motivo)
  const [waitingModalTicket, setWaitingModalTicket] = useState<TiTicket | null>(null);
  const [waitingReason, setWaitingReason] = useState('');
  const [waitingAssignee, setWaitingAssignee] = useState(TI_TECHNICIANS[0]);
  const [waitingError, setWaitingError] = useState('');
  const [submittingWaiting, setSubmittingWaiting] = useState(false);

  // Modal: Finalizar Atendimento?
  const [finalizeModalTicket, setFinalizeModalTicket] = useState<TiTicket | null>(null);
  const [finalizeNote, setFinalizeNote] = useState('');
  const [finalizeAssignee, setFinalizeAssignee] = useState(TI_TECHNICIANS[0]);
  const [finalizeError, setFinalizeError] = useState('');
  const [submittingFinalize, setSubmittingFinalize] = useState(false);

  const ticketOsCodeMap = useMemo(() => buildTicketOsCodeMap(tickets), [tickets]);

  useEffect(() => {
    if (!focusSignal) return;
    setUnitFilter(focusSignal.unit);
    if (focusSignal.status === 'aguardando_usuario') {
      setStatusFilter('aguardando_usuario');
    } else if (focusSignal.status === 'resolvido') {
      setStatusFilter('resolvido');
    } else if (focusSignal.status === 'cancelado') {
      setStatusFilter('cancelado');
    } else {
      setStatusFilter('em_atendimento');
    }
  }, [focusSignal]);

  // Ensure server-fresh ticket sync whenever opening the Tickets view
  useEffect(() => {
    if (!onRefreshFromServer) return;
    void onRefreshFromServer().catch(() => {});
  }, [onRefreshFromServer]);

  // Cached ticket attachments keyed by ticketId + count
  const [attachmentsByTicket, setAttachmentsByTicket] = useState<
    Record<string, TiTicketAttachment[]>
  >({});
  const fetchedAttKeyRef = useRef<Record<string, string>>({});

  // Live ticket messages keyed by ticketId
  const [messagesByTicket, setMessagesByTicket] = useState<
    Record<string, TiTicketMessage[]>
  >({});

  // Per-ticket compose state (draft text, chosen TI sender, sending flag, error, feedback)
  const [draftByTicket, setDraftByTicket] = useState<Record<string, string>>({});
  const [senderByTicket, setSenderByTicket] = useState<Record<string, string>>({});
  const [sendingTicketId, setSendingTicketId] = useState<string | null>(null);
  const [messageErrorByTicket, setMessageErrorByTicket] = useState<
    Record<string, string>
  >({});
  const [sentFeedbackId, setSentFeedbackId] = useState<string | null>(null);

  // Lightbox preview for enlarged screenshot
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(
    null
  );

  const openCountByUnit = useMemo(() => {
    let all = 0;
    let jag = 0;
    let lim = 0;
    for (const t of tickets) {
      const isActive =
        t.status === 'aberto' ||
        t.status === 'em_atendimento' ||
        t.status === 'aguardando_usuario';
      if (!isActive) continue;
      all += 1;
      if (t.unit === 'JAG' || t.unit === 'AMBAS') jag += 1;
      if (t.unit === 'LIM' || t.unit === 'AMBAS') lim += 1;
    }
    return { ALL: all, JAG: jag, LIM: lim };
  }, [tickets]);

  const unitScopedTickets = useMemo(() => {
    if (unitFilter === 'ALL') return tickets;
    return tickets.filter((t) => t.unit === unitFilter || t.unit === 'AMBAS');
  }, [tickets, unitFilter]);

  const counts = useMemo(() => {
    let inProgress = 0;
    let waitingOthers = 0;
    let resolved = 0;
    let canceled = 0;
    for (const t of unitScopedTickets) {
      if (t.status === 'aberto' || t.status === 'em_atendimento') inProgress += 1;
      else if (t.status === 'aguardando_usuario') waitingOthers += 1;
      else if (t.status === 'resolvido') resolved += 1;
      else if (t.status === 'cancelado') canceled += 1;
    }
    return { inProgress, waitingOthers, resolved, canceled };
  }, [unitScopedTickets]);

  const visibleWorkflowTabs = useMemo(() => {
    if (counts.canceled > 0) {
      return [...WORKFLOW_TABS, { id: 'cancelado' as const, label: 'Cancelados' }];
    }
    return WORKFLOW_TABS;
  }, [counts.canceled]);

  useEffect(() => {
    if (statusFilter === 'cancelado' && counts.canceled === 0) {
      setStatusFilter('em_atendimento');
    }
  }, [statusFilter, counts.canceled]);

  const filteredTickets = useMemo(() => {
    return unitScopedTickets.filter((t) => {
      if (statusFilter === 'em_atendimento') {
        return t.status === 'aberto' || t.status === 'em_atendimento';
      }
      return t.status === statusFilter;
    });
  }, [unitScopedTickets, statusFilter]);

  // Fetch attachments once for visible tickets that have attachmentsCount > 0
  useEffect(() => {
    for (const ticket of filteredTickets) {
      if (ticket.attachmentsCount <= 0) continue;
      const cacheKey = `${ticket.id}:${ticket.attachmentsCount}`;
      if (fetchedAttKeyRef.current[ticket.id] === cacheKey) continue;
      fetchedAttKeyRef.current[ticket.id] = cacheKey;

      void fetchTicketAttachments(ticket.id)
        .then((atts) => {
          setAttachmentsByTicket((prev) => ({ ...prev, [ticket.id]: atts }));
        })
        .catch(() => {
          delete fetchedAttKeyRef.current[ticket.id];
        });
    }
  }, [filteredTickets]);

  const activeVisibleTicketIdsKey = useMemo(
    () =>
      filteredTickets
        .filter(
          (t) =>
            t.status === 'aberto' ||
            t.status === 'em_atendimento' ||
            t.status === 'aguardando_usuario' ||
            t.status === 'resolvido'
        )
        .slice(0, 30)
        .map((t) => t.id)
        .join(','),
    [filteredTickets]
  );

  // Real-time message subscription for visible tickets so APK replies and multi-TI responses sync live
  useEffect(() => {
    if (!activeVisibleTicketIdsKey) return;
    const ticketIds = activeVisibleTicketIdsKey.split(',').filter(Boolean);
    const unsubs = ticketIds.map((ticketId) =>
      subscribeTicketMessages(
        ticketId,
        (msgs) => {
          setMessagesByTicket((prev) => ({ ...prev, [ticketId]: msgs }));
        },
        () => {
          // Keep current state silently if listener encounters transient error
        }
      )
    );
    return () => {
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [activeVisibleTicketIdsKey]);

  const handleStatusTransition = async (
    ticket: TiTicket,
    nextStatus: ActiveTicketTab
  ) => {
    setUpdatingStatusId(ticket.id);
    try {
      const chosenSender =
        senderByTicket[ticket.id] || ticket.assignedTo || TI_TECHNICIANS[0];
      await onUpdateTicketStatus(
        ticket.id,
        nextStatus,
        ticket.assignedTo || chosenSender
      );
      setStatusFilter(nextStatus);
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const openWaitingModal = (ticket: TiTicket) => {
    const defaultSender =
      senderByTicket[ticket.id] ||
      (TI_TECHNICIANS.includes(ticket.assignedTo) ? ticket.assignedTo : TI_TECHNICIANS[0]);
    setWaitingModalTicket(ticket);
    setWaitingReason('');
    setWaitingAssignee(defaultSender);
    setWaitingError('');
  };

  const handleConfirmWaiting = async () => {
    if (!waitingModalTicket) return;
    const reason = waitingReason.trim();
    if (!reason) {
      setWaitingError('Explique o motivo ou informe qual setor está sendo aguardado.');
      return;
    }

    setSubmittingWaiting(true);
    setWaitingError('');
    try {
      await onUpdateTicketStatus(
        waitingModalTicket.id,
        'aguardando_usuario',
        waitingAssignee,
        reason
      );
      const created = await onSendAdminMessage(waitingModalTicket.id, {
        senderName: waitingAssignee,
        statusAtSend: 'aguardando_usuario',
        body: `Aguardando outros setores: ${reason}`,
      });
      setMessagesByTicket((prev) => {
        const existing = prev[waitingModalTicket.id] || [];
        if (existing.some((m) => m.id === created.id)) return prev;
        return { ...prev, [waitingModalTicket.id]: [...existing, created] };
      });
      setWaitingModalTicket(null);
      setStatusFilter('aguardando_usuario');
    } catch (err) {
      setWaitingError(
        err instanceof Error ? err.message : 'Não foi possível atualizar o chamado.'
      );
    } finally {
      setSubmittingWaiting(false);
    }
  };

  const openFinalizeModal = (ticket: TiTicket) => {
    const defaultSender =
      senderByTicket[ticket.id] ||
      (TI_TECHNICIANS.includes(ticket.assignedTo) ? ticket.assignedTo : TI_TECHNICIANS[0]);
    setFinalizeModalTicket(ticket);
    setFinalizeNote(ticket.internalReport || '');
    setFinalizeAssignee(defaultSender);
    setFinalizeError('');
  };

  const handleConfirmFinalize = async () => {
    if (!finalizeModalTicket) return;
    const note = finalizeNote.trim();
    setSubmittingFinalize(true);
    setFinalizeError('');
    try {
      await onUpdateTicketStatus(
        finalizeModalTicket.id,
        'resolvido',
        finalizeAssignee,
        undefined,
        note
      );
      setFinalizeModalTicket(null);
      setStatusFilter('resolvido');
    } catch (err) {
      setFinalizeError(
        err instanceof Error ? err.message : 'Não foi possível finalizar o atendimento.'
      );
    } finally {
      setSubmittingFinalize(false);
    }
  };

  const submitInlineMessage = async (ticket: TiTicket) => {
    const draft = (draftByTicket[ticket.id] || '').trim();
    if (!draft) {
      setMessageErrorByTicket((prev) => ({
        ...prev,
        [ticket.id]: 'Digite uma mensagem antes de pressionar Enter para enviar.',
      }));
      return;
    }

    const senderName =
      senderByTicket[ticket.id] ||
      (TI_TECHNICIANS.includes(ticket.assignedTo)
        ? ticket.assignedTo
        : TI_TECHNICIANS[0]);

    const effectiveStatus: TicketStatus =
      ticket.status === 'aberto' ? 'em_atendimento' : ticket.status;

    setSendingTicketId(ticket.id);
    setMessageErrorByTicket((prev) => ({ ...prev, [ticket.id]: '' }));
    try {
      if (ticket.status === 'aberto') {
        await onUpdateTicketStatus(ticket.id, 'em_atendimento', senderName);
      }
      const created = await onSendAdminMessage(ticket.id, {
        senderName,
        statusAtSend: effectiveStatus,
        body: draft,
      });

      setMessagesByTicket((prev) => {
        const existing = prev[ticket.id] || [];
        if (existing.some((m) => m.id === created.id)) return prev;
        return { ...prev, [ticket.id]: [...existing, created] };
      });
      setDraftByTicket((prev) => ({ ...prev, [ticket.id]: '' }));
      setSentFeedbackId(ticket.id);
      window.setTimeout(() => {
        setSentFeedbackId((curr) => (curr === ticket.id ? null : curr));
      }, 2600);
    } catch (err) {
      setMessageErrorByTicket((prev) => ({
        ...prev,
        [ticket.id]:
          err instanceof Error
            ? err.message
            : 'Não foi possível enviar a mensagem. Tente novamente.',
      }));
    } finally {
      setSendingTicketId(null);
    }
  };

  const handleManualServerRefresh = async () => {
    if (!onRefreshFromServer) return;
    setRefreshingServer(true);
    try {
      await onRefreshFromServer();
    } finally {
      setRefreshingServer(false);
    }
  };

  const handleConfirmClearAll = async () => {
    if (!onDeleteAllTickets) return;
    setClearingAll(true);
    try {
      await onDeleteAllTickets();
      setConfirmClearAll(false);
    } finally {
      setClearingAll(false);
    }
  };

  const totalNonCanceledAll = useMemo(
    () => tickets.filter((t) => t.status !== 'cancelado').length,
    [tickets]
  );

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header Card */}
      <section className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <LifeBuoy className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Tickets e Atendimento
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Total exato no servidor:{' '}
              <strong className="text-slate-900 dark:text-white tabular-nums">
                {totalNonCanceledAll} chamado(s) · {openCountByUnit.ALL} aberto(s)
              </strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onRefreshFromServer && (
            <button
              type="button"
              disabled={refreshingServer}
              onClick={() => void handleManualServerRefresh()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-xl transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshingServer ? 'animate-spin' : ''}`}
              />
              <span>Atualizar</span>
            </button>
          )}

          {onDeleteAllTickets && tickets.length > 0 && (
            confirmClearAll ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => void handleConfirmClearAll()}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {clearingAll ? 'Excluindo...' : `Confirmar (${tickets.length})`}
                </button>
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => setConfirmClearAll(false)}
                  className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 dark:text-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-xl cursor-pointer"
                >
                  Não
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-300 dark:text-rose-300 dark:bg-[#162032] dark:hover:bg-rose-950/50 dark:border-rose-500/35 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar Chamados</span>
              </button>
            )
          )}
        </div>
      </section>

      {/* Summary KPIs aligned with the 3 workflow tabs */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-600 dark:text-slate-400">Andamento</p>
          <p className="text-2xl font-bold tabular-nums text-sky-700 dark:text-sky-300">
            {counts.inProgress}
          </p>
        </div>
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-600 dark:text-slate-400">Aguardando Outros Setores</p>
          <p className="text-2xl font-bold tabular-nums text-orange-700 dark:text-orange-300">
            {counts.waitingOthers}
          </p>
        </div>
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-600 dark:text-slate-400">Finalizado</p>
          <p className="text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {counts.resolved}
          </p>
        </div>
      </section>

      {/* Filters Toolbar: workflow tabs + 2 farm unit buttons */}
      <section className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {visibleWorkflowTabs.map((tab) => {
            const active = statusFilter === tab.id;
            const tabCount =
              tab.id === 'em_atendimento'
                ? counts.inProgress
                : tab.id === 'aguardando_usuario'
                  ? counts.waitingOthers
                  : tab.id === 'resolvido'
                    ? counts.resolved
                    : counts.canceled;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  active
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-[#EAEFF5] text-slate-700 hover:text-slate-900 border border-slate-300 dark:bg-[#162032] dark:text-slate-300 dark:hover:text-white dark:border-slate-800'
                }`}
              >
                {tab.label} ({tabCount})
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center gap-1 bg-[#EAEFF5] border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-lg p-1 self-start lg:self-auto">
          {UNIT_OPTIONS.map((opt) => {
            const openOnUnit = openCountByUnit[opt.id];
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setUnitFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  unitFilter === opt.id
                    ? 'bg-slate-800 text-white dark:bg-slate-700'
                    : openOnUnit > 0
                      ? 'text-amber-700 hover:text-slate-900 dark:text-amber-300 dark:hover:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {opt.label} ({openOnUnit})
              </button>
            );
          })}
        </div>
      </section>

      {/* Tickets List */}
      {filteredTickets.length === 0 ? (
        <section className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-2xl p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-600 dark:text-amber-400 mx-auto">
            <LifeBuoy className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {unitScopedTickets.length === 0
                ? 'Nenhum chamado registrado'
                : `Nenhum chamado em "${STATUS_LABELS[statusFilter]}"`}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {unitScopedTickets.length === 0
                ? 'Os chamados enviados pelos colaboradores aparecerão aqui automaticamente.'
                : 'Veja outra aba de status acima para visualizar os chamados existentes.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {statusFilter !== 'em_atendimento' && counts.inProgress > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('em_atendimento')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer"
              >
                <span>Ver {counts.inProgress} em Andamento</span>
              </button>
            )}
            {statusFilter !== 'aguardando_usuario' && counts.waitingOthers > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('aguardando_usuario')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-300 dark:text-orange-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-orange-500/35 rounded-lg transition-colors cursor-pointer"
              >
                <span>Ver {counts.waitingOthers} em Aguardando Outros Setores</span>
              </button>
            )}
            {statusFilter !== 'resolvido' && counts.resolved > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('resolvido')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 dark:text-emerald-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-emerald-500/35 rounded-lg transition-colors cursor-pointer"
              >
                <span>Ver {counts.resolved} Finalizado(s)</span>
              </button>
            )}
            {unitFilter !== 'ALL' && openCountByUnit.ALL > openCountByUnit[unitFilter] && (
              <button
                type="button"
                onClick={() => {
                  setUnitFilter('ALL');
                  setStatusFilter('em_atendimento');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer"
              >
                <span>Mostrar Todas as Fazendas ({openCountByUnit.ALL} aberto(s))</span>
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          {filteredTickets.map((ticket) => {
            const isConfirming = confirmActionId === ticket.id;
            const isUpdatingStatus = updatingStatusId === ticket.id;
            const osCode = ticketOsCodeMap[ticket.id] || ticket.ticketCode;
            const ticketAttachments = attachmentsByTicket[ticket.id] || [];
            const ticketMessages = messagesByTicket[ticket.id] || [];
            const adminWaLinks = getTiAdminsWhatsappLinks(ticket);
            const showMessagingArea =
              ticket.status === 'aberto' ||
              ticket.status === 'em_atendimento' ||
              ticket.status === 'aguardando_usuario' ||
              ticket.status === 'resolvido';
            const selectedSender =
              senderByTicket[ticket.id] ||
              (TI_TECHNICIANS.includes(ticket.assignedTo)
                ? ticket.assignedTo
                : TI_TECHNICIANS[0]);
            const draftMsg = draftByTicket[ticket.id] || '';
            const msgError = messageErrorByTicket[ticket.id] || '';
            const isSendingMsg = sendingTicketId === ticket.id;

            return (
              <article
                key={ticket.id}
                className="bg-[#F9FAFC] border border-slate-200 hover:border-slate-300 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 dark:hover:border-slate-700 rounded-2xl p-5 sm:p-6 transition-colors space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <span
                        title={`Ref.: ${ticket.ticketCode}`}
                        className="font-bold tabular-nums text-amber-700 dark:text-amber-300"
                      >
                        {osCode}
                      </span>
                      <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                      <span className={`font-semibold ${STATUS_TEXT_CLASS[ticket.status]}`}>
                        {STATUS_LABELS[ticket.status]}
                      </span>
                      <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold ${URGENCY_TEXT_CLASS[ticket.urgency]}`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full ${URGENCY_DOT_CLASS[ticket.urgency]}`}
                        />
                        <span>{URGENCY_LABELS[ticket.urgency]}</span>
                      </span>
                      <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                      <span className="text-slate-700 dark:text-slate-300">
                        {formatUnitLabel(ticket.unit)} — {ticket.sector}
                      </span>
                      <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                      <span className="text-slate-500 tabular-nums">
                        {formatTimestamp(ticket.createdAt)}
                      </span>
                    </div>

                    <h2 className="text-base font-bold text-slate-900 dark:text-white break-words">
                      {ticket.title}
                    </h2>

                    {ticket.description && (
                      <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                        {ticket.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                      <span>
                        Colaborador:{' '}
                        <strong className="font-semibold text-slate-900 dark:text-slate-200">
                          {ticket.requesterName}
                        </strong>
                      </span>
                      {ticket.assignedTo && (
                        <span>
                          Responsável TI:{' '}
                          <strong className="font-semibold text-sky-700 dark:text-sky-300">
                            {ticket.assignedTo}
                          </strong>
                        </span>
                      )}
                    </div>

                    {/* 3 TI Admins WhatsApp Dispatch Links */}
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400 pt-0.5">
                      <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                        <MessageCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>WhatsApp 3 ADM TI:</span>
                      </span>
                      {adminWaLinks.map((adm, idx) => (
                        <span key={adm.id} className="inline-flex items-center gap-2.5">
                          <a
                            href={adm.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-emerald-700 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-300 underline-offset-2 hover:underline whitespace-nowrap"
                          >
                            {adm.name}
                          </a>
                          {idx < adminWaLinks.length - 1 && (
                            <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                          )}
                        </span>
                      ))}
                    </div>

                    {ticket.internalReport && (
                      <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/20 px-3 py-2 text-xs">
                        <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                          Relatório da OS (uso interno TI · não enviado ao colaborador)
                        </p>
                        <p className="text-slate-800 dark:text-slate-200 whitespace-pre-wrap mt-0.5 leading-relaxed">
                          {ticket.internalReport}
                        </p>
                      </div>
                    )}

                    {/* Attachments gallery (prints & videos) */}
                    {ticketAttachments.length > 0 && (
                      <div className="pt-2 flex flex-wrap gap-3">
                        {ticketAttachments.map((att) =>
                          att.kind === 'image' ? (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() =>
                                setPreviewImage({ url: att.url, name: att.fileName })
                              }
                              className="group relative rounded-xl overflow-hidden border border-slate-300 hover:border-amber-500 bg-white dark:border-slate-700 dark:hover:border-amber-400/70 dark:bg-[#090E1A] cursor-pointer transition-colors"
                              title={`Ampliar ${att.fileName}`}
                            >
                              <img
                                src={att.url}
                                alt={att.fileName}
                                className="w-28 h-20 object-cover group-hover:opacity-90 transition-opacity"
                              />
                            </button>
                          ) : (
                            <div
                              key={att.id}
                              className="rounded-xl overflow-hidden border border-slate-300 bg-white dark:border-slate-700 dark:bg-[#090E1A] max-w-[260px]"
                            >
                              <video
                                src={att.url}
                                controls
                                preload="metadata"
                                className="w-60 max-h-36 bg-black"
                              />
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  {/* Quick Status Transition Actions (hidden once Finalizado) + Delete */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {ticket.status === 'aguardando_usuario' && (
                      <button
                        type="button"
                        disabled={isUpdatingStatus}
                        onClick={() =>
                          void handleStatusTransition(ticket, 'em_atendimento')
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-300 dark:text-sky-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-sky-500/35 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                      >
                        Andamento
                      </button>
                    )}

                    {(ticket.status === 'aberto' ||
                      ticket.status === 'em_atendimento') && (
                      <button
                        type="button"
                        disabled={isUpdatingStatus}
                        onClick={() => openWaitingModal(ticket)}
                        className="px-3 py-1.5 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-300 dark:text-orange-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-orange-500/35 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                      >
                        Aguardando Outros Setores
                      </button>
                    )}

                    {ticket.status !== 'resolvido' && (
                      <button
                        type="button"
                        disabled={isUpdatingStatus}
                        onClick={() => openFinalizeModal(ticket)}
                        className="px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 dark:text-emerald-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-emerald-500/35 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                      >
                        Finalizar Atendimento?
                      </button>
                    )}

                    {isConfirming ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmActionId(null);
                            void onDeleteTicket(ticket.id);
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Confirmar Exclusão
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmActionId(null)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 dark:text-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                        >
                          Não
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmActionId(ticket.id)}
                        title="Excluir chamado"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-500 hover:text-rose-600 bg-[#EAEFF5] hover:bg-rose-50 border border-slate-300 dark:text-slate-400 dark:hover:text-rose-400 dark:bg-[#162032] dark:hover:bg-rose-950/40 dark:border-slate-800 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Admin-to-Collaborator Messaging Area ONLY for Andamento, Aguardando Outros Setores, and Finalizado */}
                {showMessagingArea && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Mensagens para o Colaborador (App)
                      </p>

                      <div className="flex items-center gap-2">
                        <label
                          htmlFor={`sender-${ticket.id}`}
                          className="text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap"
                        >
                          ADM TI:
                        </label>
                        <select
                          id={`sender-${ticket.id}`}
                          value={selectedSender}
                          onChange={(e) =>
                            setSenderByTicket((prev) => ({
                              ...prev,
                              [ticket.id]: e.target.value,
                            }))
                          }
                          className="px-2.5 py-1 text-xs font-semibold bg-white border border-slate-300 text-slate-900 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg dark:text-white focus:outline-none focus:border-amber-400"
                        >
                          {TI_TECHNICIANS.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Message History Timeline */}
                    {ticketMessages.length > 0 ? (
                      <div className="space-y-2.5">
                        {ticketMessages.map((msg) => (
                          <div
                            key={msg.id}
                            className="flex items-start gap-2.5 text-xs pl-1"
                          >
                            {msg.statusAtSend === 'resolvido' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            ) : (
                              <Clock className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                            )}
                            <div className="space-y-0.5 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500 dark:text-slate-400">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {msg.senderName}{' '}
                                  {msg.senderRole === 'admin' ? '(TI)' : ''}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className={STATUS_TEXT_CLASS[msg.statusAtSend]}>
                                  {STATUS_LABELS[msg.statusAtSend]}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums text-slate-500">
                                  {formatTimestamp(msg.createdAt)}
                                </span>
                              </div>
                              <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                                {msg.body}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : ticket.resolution ? (
                      <div className="flex items-start gap-2.5 text-xs pl-1">
                        {ticket.status === 'resolvido' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <Clock className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-0.5">
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            Último retorno da TI
                          </p>
                          <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {ticket.resolution}
                          </p>
                        </div>
                      </div>
                    ) : null}

                    {/* Inline Compose Form (Enter to send) */}
                    <div className="space-y-1.5">
                      <textarea
                        rows={2}
                        maxLength={2000}
                        disabled={isSendingMsg}
                        value={draftMsg}
                        onChange={(e) =>
                          setDraftByTicket((prev) => ({
                            ...prev,
                            [ticket.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (!isSendingMsg) {
                              void submitInlineMessage(ticket);
                            }
                          }
                        }}
                        placeholder={`${getComposePlaceholder(ticket.status)} (Pressione Enter para enviar · Shift+Enter quebra linha)`}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 dark:bg-[#090E1A] dark:border-slate-700 dark:text-white dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-400 resize-y disabled:opacity-60"
                      />

                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>Pressione Enter para enviar automaticamente ao colaborador.</span>
                        {isSendingMsg && (
                          <span className="font-semibold text-amber-600 dark:text-amber-300">
                            Enviando...
                          </span>
                        )}
                      </div>

                      {msgError && (
                        <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                          {msgError}
                        </p>
                      )}
                      {sentFeedbackId === ticket.id && (
                        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          Mensagem enviada e sincronizada para o aplicativo do colaborador.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}

      {/* Modal: Explicar Motivo - Aguardando Outros Setores */}
      {waitingModalTicket && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
            <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Aguardando Outros Setores
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {ticketOsCodeMap[waitingModalTicket.id] || waitingModalTicket.ticketCode} · {waitingModalTicket.title}
                </p>
              </div>
              <button
                type="button"
                disabled={submittingWaiting}
                onClick={() => setWaitingModalTicket(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Responsável TI
                </label>
                <select
                  value={waitingAssignee}
                  onChange={(e) => setWaitingAssignee(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg dark:text-white focus:outline-none focus:border-amber-400"
                >
                  {TI_TECHNICIANS.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Explique o motivo / setor aguardado <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={1900}
                  autoFocus
                  value={waitingReason}
                  onChange={(e) => setWaitingReason(e.target.value)}
                  placeholder="Ex.: Aguardando aprovação de compras para troca da fonte / Aguardando retorno da manutenção predial..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-[#090E1A] dark:border-slate-700 dark:text-white dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-amber-400"
                />
              </div>

              {waitingError && (
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                  {waitingError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={submittingWaiting}
                  onClick={() => setWaitingModalTicket(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-300 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={submittingWaiting}
                  onClick={() => void handleConfirmWaiting()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-500 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {submittingWaiting ? 'Salvando...' : 'Confirmar e Informar Motivo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Finalizar Atendimento? */}
      {finalizeModalTicket && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
            <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Finalizar Atendimento?
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {ticketOsCodeMap[finalizeModalTicket.id] || finalizeModalTicket.ticketCode} · {finalizeModalTicket.title}
                </p>
              </div>
              <button
                type="button"
                disabled={submittingFinalize}
                onClick={() => setFinalizeModalTicket(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Responsável TI
                </label>
                <select
                  value={finalizeAssignee}
                  onChange={(e) => setFinalizeAssignee(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg dark:text-white focus:outline-none focus:border-emerald-400"
                >
                  {TI_TECHNICIANS.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Relatório interno da OS — O que foi feito (opcional · vai apenas para o relatório, não vai para o colaborador)
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  autoFocus
                  value={finalizeNote}
                  onChange={(e) => setFinalizeNote(e.target.value)}
                  placeholder="Descreva tecnicamente o que foi feito para constar apenas no relatório de OS (o colaborador não verá este texto)..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 dark:bg-[#090E1A] dark:border-slate-700 dark:text-white dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-emerald-400"
                />
              </div>

              {finalizeError && (
                <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                  {finalizeError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={submittingFinalize}
                  onClick={() => setFinalizeModalTicket(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-300 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={submittingFinalize}
                  onClick={() => void handleConfirmFinalize()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {submittingFinalize ? 'Finalizando...' : 'Sim, Finalizar Atendimento'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox for Enlarged Screenshot */}
      {previewImage && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center gap-3"
          >
            <div className="w-full flex items-center justify-between gap-4 text-xs text-slate-300">
              <span className="truncate font-semibold">{previewImage.name}</span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                aria-label="Fechar imagem"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewImage.url}
              alt={previewImage.name}
              className="max-w-full max-h-[82vh] rounded-xl border border-slate-700 object-contain bg-[#090E1A]"
            />
          </div>
        </div>
      )}
    </div>
  );
}
