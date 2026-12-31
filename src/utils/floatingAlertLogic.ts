import type { TicketUrgency, TiTicket } from '../services/tiTicketsService';

export const URGENCY_PRIORITY: Record<TicketUrgency, number> = {
  critica: 4,
  alta: 3,
  media: 2,
  baixa: 1,
};

export const URGENCY_META: Record<
  TicketUrgency,
  {
    label: string;
    colorWord: string;
    flashClass: string;
    dotClass: string;
    hexBright: string;
    hexDark: string;
    pipDot: string;
  }
> = {
  critica: {
    label: 'Urgência Crítica',
    colorWord: 'Vermelho',
    flashClass: 'animate-urgency-critica',
    dotClass: 'bg-rose-500',
    hexBright: '#e11d48',
    hexDark: '#881337',
    pipDot: '#fb7185',
  },
  alta: {
    label: 'Urgência Alta',
    colorWord: 'Laranja',
    flashClass: 'animate-urgency-alta',
    dotClass: 'bg-orange-500',
    hexBright: '#ea580c',
    hexDark: '#7c2d12',
    pipDot: '#fb923c',
  },
  media: {
    label: 'Urgência Média',
    colorWord: 'Amarelo',
    flashClass: 'animate-urgency-media',
    dotClass: 'bg-amber-400',
    hexBright: '#d97706',
    hexDark: '#78350f',
    pipDot: '#fbbf24',
  },
  baixa: {
    label: 'Urgência Baixa',
    colorWord: 'Verde',
    flashClass: 'animate-urgency-baixa',
    dotClass: 'bg-emerald-400',
    hexBright: '#059669',
    hexDark: '#064e3b',
    pipDot: '#34d399',
  },
};

export function isTicketOpenForAlert(ticket: Pick<TiTicket, 'status'>): boolean {
  return (
    ticket.status === 'aberto' ||
    ticket.status === 'em_atendimento' ||
    ticket.status === 'aguardando_usuario'
  );
}

export function getSortedOpenTickets(tickets: TiTicket[]): TiTicket[] {
  const active = tickets.filter(isTicketOpenForAlert);
  return [...active].sort((a, b) => {
    const aNew = a.status === 'aberto' ? 1 : 0;
    const bNew = b.status === 'aberto' ? 1 : 0;
    if (aNew !== bNew) return bNew - aNew;
    const urgDiff = URGENCY_PRIORITY[b.urgency] - URGENCY_PRIORITY[a.urgency];
    if (urgDiff !== 0) return urgDiff;
    const ta = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
    const tb = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
    return tb - ta;
  });
}

export function getDistinctActiveUrgencies(openTickets: TiTicket[]): TicketUrgency[] {
  const present = new Set<TicketUrgency>();
  for (const t of openTickets) {
    present.add(t.urgency);
  }
  return (['critica', 'alta', 'media', 'baixa'] as TicketUrgency[]).filter((u) =>
    present.has(u)
  );
}

export function buildMultiUrgencyConicGradient(urgencies: TicketUrgency[]): string {
  if (urgencies.length === 0) return '';
  if (urgencies.length === 1) return URGENCY_META[urgencies[0]].hexBright;
  const step = 100 / urgencies.length;
  const stops = urgencies.map((u, idx) => {
    const start = (idx * step).toFixed(2);
    const end = ((idx + 1) * step).toFixed(2);
    return `${URGENCY_META[u].hexBright} ${start}% ${end}%`;
  });
  return `conic-gradient(from -90deg, ${stops.join(', ')})`;
}

export function buildMultiUrgencyLinearGradient(urgencies: TicketUrgency[]): string {
  if (urgencies.length === 0) return '';
  if (urgencies.length === 1) return URGENCY_META[urgencies[0]].hexBright;
  const step = 100 / urgencies.length;
  const stops = urgencies.map((u, idx) => {
    const start = (idx * step).toFixed(2);
    const end = ((idx + 1) * step).toFixed(2);
    return `${URGENCY_META[u].hexBright} ${start}%, ${URGENCY_META[u].hexBright} ${end}%`;
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
