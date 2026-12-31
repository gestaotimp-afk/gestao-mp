import {
  useEffect,
  useState,
  type FormEvent,
} from 'react';
import {
  CheckCircle2,
  Clock,
  Info,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  cancelCollaboratorTicket,
  fetchTicketAttachments,
  getTicketDisplayCode,
  sendCollaboratorReply,
  subscribeTicketMessages,
  type TicketStatus,
  type TicketUrgency,
  type TiTicket,
  type TiTicketAttachment,
  type TiTicketMessage,
} from '../services/ticketsClientService';

interface TicketDetailSheetProps {
  ticket: TiTicket | null;
  collaboratorName: string;
  onClose: () => void;
}

const STATUS_LABELS: Record<TicketStatus, string> = {
  aberto: 'Em Andamento',
  em_atendimento: 'Em Andamento',
  aguardando_usuario: 'Aguardando Outros Setores',
  resolvido: 'Finalizado',
  cancelado: 'Cancelado',
};

const STATUS_EXPLANATION: Record<TicketStatus, string> = {
  aberto: 'Seu chamado foi enviado para a fila da Administração de TI e aguarda início do atendimento.',
  em_atendimento: 'A equipe de TI já iniciou o atendimento deste chamado.',
  aguardando_usuario: 'O chamado está aguardando retorno ou liberação de outro setor para prosseguir.',
  resolvido: 'Atendimento finalizado pela equipe de TI.',
  cancelado: 'Este chamado foi cancelado.',
};

const STATUS_TEXT_CLASS: Record<TicketStatus, string> = {
  aberto: 'text-sky-300',
  em_atendimento: 'text-sky-300',
  aguardando_usuario: 'text-orange-300',
  resolvido: 'text-emerald-400',
  cancelado: 'text-slate-500',
};

const URGENCY_LABELS: Record<TicketUrgency, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  critica: 'Crítica',
};

const URGENCY_DOT_CLASS: Record<TicketUrgency, string> = {
  baixa: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]',
  media: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.65)]',
  alta: 'bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.7)]',
  critica: 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.85)]',
};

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

export function TicketDetailSheet({
  ticket,
  collaboratorName,
  onClose,
}: TicketDetailSheetProps) {
  const [messages, setMessages] = useState<TiTicketMessage[]>([]);
  const [attachments, setAttachments] = useState<TiTicketAttachment[]>([]);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replyError, setReplyError] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [previewImg, setPreviewImg] = useState<string | null>(null);

  const ticketId = ticket?.id ?? null;
  const attachmentsCount = ticket?.attachmentsCount ?? 0;

  useEffect(() => {
    setConfirmCancel(false);
    setReplyText('');
    setReplyError('');
    setPreviewImg(null);

    if (!ticketId) {
      setMessages([]);
      setAttachments([]);
      return;
    }

    const unsub = subscribeTicketMessages(
      ticketId,
      (nextMsgs) => setMessages(nextMsgs),
      () => {
        // Keep silent if empty
      }
    );

    if (attachmentsCount > 0) {
      void fetchTicketAttachments(ticketId)
        .then((atts) => setAttachments(atts))
        .catch(() => setAttachments([]));
    } else {
      setAttachments([]);
    }

    return unsub;
  }, [ticketId, attachmentsCount]);

  if (!ticket) return null;

  const canReply =
    ticket.status === 'aberto' ||
    ticket.status === 'em_atendimento' ||
    ticket.status === 'aguardando_usuario';

  const canCancel =
    ticket.status === 'aberto' || ticket.status === 'aguardando_usuario';

  const handleCancelTicket = async () => {
    setCanceling(true);
    setReplyError('');
    try {
      await cancelCollaboratorTicket(ticket.id);
      setConfirmCancel(false);
      onClose();
    } catch (err) {
      setReplyError(
        err instanceof Error ? err.message : 'Não foi possível cancelar o chamado.'
      );
    } finally {
      setCanceling(false);
    }
  };

  const handleReplySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!replyText.trim()) return;
    setSendingReply(true);
    setReplyError('');
    try {
      await sendCollaboratorReply(
        ticket.id,
        collaboratorName || ticket.requesterName,
        ticket.status,
        replyText
      );
      setReplyText('');
    } catch (err) {
      setReplyError(
        err instanceof Error ? err.message : 'Não foi possível enviar a mensagem.'
      );
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl bg-[#111827] border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-700 rounded-full mx-auto mt-3 shrink-0" />

        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold tabular-nums text-amber-300">
                {getTicketDisplayCode(ticket)}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className={`font-semibold ${STATUS_TEXT_CLASS[ticket.status]}`}>
                {STATUS_LABELS[ticket.status]}
              </span>
            </div>
            <h2 className="text-base font-bold text-white truncate">
              {ticket.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Fechar detalhes"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Request info */}
          <div className="space-y-2">
            <p className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${URGENCY_DOT_CLASS[ticket.urgency]}`}
                title={`Urgência ${URGENCY_LABELS[ticket.urgency]}`}
                aria-label={`Urgência ${URGENCY_LABELS[ticket.urgency]}`}
              />
              <span>
                {ticket.unit === 'LIM'
                  ? 'Fazenda de Limoeiro'
                  : ticket.unit === 'JAG'
                    ? 'Fazenda de Jaguaruana'
                    : 'Jaguaruana e Limoeiro'}{' '}
                — {ticket.sector}
              </span>
            </p>
            {ticket.description && (
              <p className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                {ticket.description}
              </p>
            )}
            {ticket.assignedTo && (
              <p className="text-xs text-slate-400">
                Responsável TI:{' '}
                <strong className="text-sky-300 font-semibold">
                  {ticket.assignedTo}
                </strong>
              </p>
            )}
          </div>

          {/* Botão / Bloco Informação */}
          <div className="pt-4 border-t border-slate-800 space-y-1.5">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <Info className="w-4 h-4" />
              <span>Informação do Atendimento</span>
            </p>
            <p className="text-sm text-slate-300 leading-relaxed">
              {ticket.resolution || STATUS_EXPLANATION[ticket.status]}
            </p>
          </div>

          {/* Attachments */}
          {attachments.length > 0 && (
            <div className="pt-4 border-t border-slate-800 space-y-2.5">
              <p className="text-xs font-semibold text-slate-300">Anexos</p>
              <div className="flex flex-wrap gap-2.5">
                {attachments.map((att) =>
                  att.kind === 'image' ? (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => setPreviewImg(att.url)}
                      className="rounded-xl overflow-hidden border border-slate-700 bg-[#090E1A] cursor-pointer"
                    >
                      <img
                        src={att.url}
                        alt={att.fileName}
                        className="w-24 h-20 object-cover"
                      />
                    </button>
                  ) : (
                    <video
                      key={att.id}
                      src={att.url}
                      controls
                      preload="metadata"
                      className="w-56 max-h-36 rounded-xl border border-slate-700 bg-black"
                    />
                  )
                )}
              </div>
            </div>
          )}

          {/* Real-time Messages from TI Admins */}
          <div className="pt-4 border-t border-slate-800 space-y-3">
            <p className="text-xs font-semibold text-slate-200">
              Mensagens da Equipe de TI
            </p>

            {messages.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhuma mensagem registrada ainda. Assim que a equipe de TI atualizar o atendimento, aparecerá aqui em tempo real.
              </p>
            ) : (
              <div className="space-y-3">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl p-3 border text-sm space-y-1 ${
                      msg.senderRole === 'admin'
                        ? 'bg-[#0D1424] border-sky-500/25'
                        : 'bg-[#162032] border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                        {msg.statusAtSend === 'resolvido' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-sky-400" />
                        )}
                        <span>
                          {msg.senderName}{' '}
                          {msg.senderRole === 'admin' ? '(ADM TI)' : '(Você)'}
                        </span>
                      </span>
                      <span className="text-slate-500 tabular-nums">
                        {formatTimestamp(msg.createdAt)}
                      </span>
                    </div>
                    <p className="text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {msg.body}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {canReply && (
              <form onSubmit={(e) => void handleReplySubmit(e)} className="pt-2 space-y-2">
                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Responder para a equipe de TI..."
                    className="flex-1 px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 resize-none"
                  />
                  <button
                    type="submit"
                    disabled={sendingReply}
                    className="min-h-[44px] px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sendingReply ? 'Enviando...' : 'Enviar'}</span>
                  </button>
                </div>
                {replyError && (
                  <p className="text-xs text-rose-300">{replyError}</p>
                )}
              </form>
            )}
          </div>

          {canCancel && (
            <div className="pt-4 border-t border-slate-800">
              {confirmCancel ? (
                <div className="flex items-center justify-between gap-2 bg-rose-950/35 border border-rose-500/35 rounded-xl p-3">
                  <span className="text-xs text-rose-200">
                    Cancelar e remover este chamado da sua lista?
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmCancel(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg cursor-pointer"
                    >
                      Não
                    </button>
                    <button
                      type="button"
                      disabled={canceling}
                      onClick={() => void handleCancelTicket()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-60 rounded-lg cursor-pointer"
                    >
                      {canceling ? 'Removendo...' : 'Sim, cancelar'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmCancel(true)}
                  className="w-full min-h-[42px] px-4 py-2 text-xs font-semibold text-rose-300 bg-[#0D1424] hover:bg-rose-950/40 border border-rose-500/30 rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Cancelar / Remover Chamado</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
        >
          <img
            src={previewImg}
            alt="Print ampliado"
            className="max-w-full max-h-[85vh] rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
}
