import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  PlanCategory,
  PlanPriority,
  PlanStatus,
  PlanUnit,
  TiPlan,
  TiPlanAttachment,
} from '../services/tiPlansService';
import type { TiTicket } from '../services/tiTicketsService';

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const UNIT_NAMES: Record<PlanUnit, string> = {
  JAG: 'FAZENDA MP JAGUARUANA',
  LIM: 'FAZENDA MP LIMOEIRO',
  AMBAS: 'FAZENDA MP JAGUARUANA & LIMOEIRO',
};

const CATEGORY_NAMES: Record<PlanCategory, string> = {
  planejamento: 'Planejamento',
  planejamento_mensal: 'Programação Mensal',
  solucao: 'Solução Técnica',
  melhoria: 'Melhoria',
  manutencao: 'Manutenção',
};

const STATUS_NAMES: Record<PlanStatus, string> = {
  pendente: 'Pendente',
  em_andamento: 'Em Andamento',
  concluido: 'Finalizado',
  arquivado: 'Arquivado',
};

const PRIORITY_NAMES: Record<PlanPriority, string> = {
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

export interface GeneratedPdfResult {
  filename: string;
  bytes: Uint8Array;
  blob: Blob;
}

export interface SelectedTicketOsReportItem {
  osCode: string;
  ticket: TiTicket;
}

export interface PdfPlanAttachmentMedia {
  id: string;
  planId: string;
  fileName: string;
  kind: 'image' | 'video';
  storageType: 'storage' | 'inline';
  mimeType: string;
  url: string;
  sizeBytes: number;
  jpegDataUrl?: string;
  width?: number;
  height?: number;
}

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function imageUrlToJpegForPdf(
  url: string
): Promise<{ jpegDataUrl: string; width: number; height: number } | null> {
  if (!url) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxDim = 1100;
        const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || img.width) * ratio));
        const height = Math.max(1, Math.round((img.naturalHeight || img.height) * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve({ jpegDataUrl, width, height });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function preparePlanAttachmentsForPdf(
  attachmentsById: Record<string, TiPlanAttachment[]>
): Promise<Record<string, PdfPlanAttachmentMedia[]>> {
  const result: Record<string, PdfPlanAttachmentMedia[]> = {};
  const entries = Object.entries(attachmentsById);
  for (const [planId, list] of entries) {
    if (!list || list.length === 0) continue;
    const prepared: PdfPlanAttachmentMedia[] = [];
    for (const item of list) {
      if (item.kind === 'image') {
        const conv = await imageUrlToJpegForPdf(item.url);
        prepared.push({
          id: item.id,
          planId: item.planId,
          fileName: item.fileName,
          kind: item.kind,
          storageType: item.storageType,
          mimeType: item.mimeType,
          url: item.url,
          sizeBytes: item.sizeBytes,
          jpegDataUrl: conv?.jpegDataUrl,
          width: conv?.width,
          height: conv?.height,
        });
      } else {
        prepared.push({
          id: item.id,
          planId: item.planId,
          fileName: item.fileName,
          kind: item.kind,
          storageType: item.storageType,
          mimeType: item.mimeType,
          url: item.url,
          sizeBytes: item.sizeBytes,
        });
      }
    }
    result[planId] = prepared;
  }
  return result;
}

function isoLocalToBrDateTime(isoLocal: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(isoLocal.trim());
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
}

function brDateTimeToIsoLocal(d: string, mo: string, y: string, h: string, mi: string): string {
  return `${y}-${mo}-${d}T${h}:${mi}`;
}

export function encodeTargetDateRange(startIsoLocal: string, endIsoLocal: string): string {
  const startBr = isoLocalToBrDateTime(startIsoLocal);
  const endBr = isoLocalToBrDateTime(endIsoLocal);
  if (startBr && endBr) {
    return `${startBr} - ${endBr}`.slice(0, 40);
  }
  if (startBr) {
    return `Início: ${startBr}`.slice(0, 40);
  }
  if (endBr) {
    return `Término: ${endBr}`.slice(0, 40);
  }
  return '';
}

export function parseTargetDateRange(targetDate: string): {
  startIso: string;
  endIso: string;
  legacyText: string;
} {
  const raw = (targetDate || '').trim();
  if (!raw) return { startIso: '', endIso: '', legacyText: '' };

  const bothMatch =
    /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/.exec(
      raw
    );
  if (bothMatch) {
    return {
      startIso: brDateTimeToIsoLocal(
        bothMatch[1],
        bothMatch[2],
        bothMatch[3],
        bothMatch[4],
        bothMatch[5]
      ),
      endIso: brDateTimeToIsoLocal(
        bothMatch[6],
        bothMatch[7],
        bothMatch[8],
        bothMatch[9],
        bothMatch[10]
      ),
      legacyText: '',
    };
  }

  const startOnly = /^In[íi]cio:\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/i.exec(raw);
  if (startOnly) {
    return {
      startIso: brDateTimeToIsoLocal(
        startOnly[1],
        startOnly[2],
        startOnly[3],
        startOnly[4],
        startOnly[5]
      ),
      endIso: '',
      legacyText: '',
    };
  }

  const endOnly = /^T[ée]rmino(?:\s+Previsto)?:\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/i.exec(
    raw
  );
  if (endOnly) {
    return {
      startIso: '',
      endIso: brDateTimeToIsoLocal(endOnly[1], endOnly[2], endOnly[3], endOnly[4], endOnly[5]),
      legacyText: '',
    };
  }

  return { startIso: '', endIso: '', legacyText: raw };
}

export function formatTargetDateDisplay(targetDate: string): string {
  const raw = (targetDate || '').trim();
  if (!raw) return '';
  const parsed = parseTargetDateRange(raw);
  if (parsed.startIso && parsed.endIso) {
    return `Início: ${isoLocalToBrDateTime(parsed.startIso)} · Término Previsto: ${isoLocalToBrDateTime(parsed.endIso)}`;
  }
  if (parsed.startIso) {
    return `Início: ${isoLocalToBrDateTime(parsed.startIso)}`;
  }
  if (parsed.endIso) {
    return `Término Previsto: ${isoLocalToBrDateTime(parsed.endIso)}`;
  }
  return raw;
}

function formatTargetDateForPdfCell(targetDate: string, fallback: string): string {
  const raw = (targetDate || '').trim();
  if (!raw) return fallback;
  const parsed = parseTargetDateRange(raw);
  if (parsed.startIso && parsed.endIso) {
    return `Início: ${isoLocalToBrDateTime(parsed.startIso)}\nTérmino: ${isoLocalToBrDateTime(parsed.endIso)}`;
  }
  if (parsed.startIso) {
    return `Início:\n${isoLocalToBrDateTime(parsed.startIso)}`;
  }
  if (parsed.endIso) {
    return `Término:\n${isoLocalToBrDateTime(parsed.endIso)}`;
  }
  return raw;
}

export function getCurrentMonthRef(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatMonthRefLabel(monthRef: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthRef.trim());
  if (!m) return monthRef;
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const monthName = MONTH_NAMES_PT[monthIdx] || m[2];
  return `${monthName} de ${year}`;
}

export function formatMonthRefSlug(monthRef: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthRef.trim());
  if (!m) return monthRef.replace(/[^a-zA-Z0-9_-]/g, '_');
  const year = m[1];
  const monthIdx = Number(m[2]) - 1;
  const rawName = (MONTH_NAMES_PT[monthIdx] || m[2])
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return `${rawName}_${year}`;
}

export function extractPlanMonthRef(plan: TiPlan): string {
  if (plan.monthRef && /^\d{4}-\d{2}$/.test(plan.monthRef.trim())) {
    return plan.monthRef.trim();
  }

  const rawDate = (plan.targetDate || '').trim();
  const brMatch = /(?:^|In[íi]cio:\s*|T[ée]rmino(?:\s+Previsto)?:\s*)(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i.exec(
    rawDate
  );
  if (brMatch) {
    const year = brMatch[3].length === 2 ? `20${brMatch[3]}` : brMatch[3];
    const month = brMatch[2].padStart(2, '0');
    return `${year}-${month}`;
  }

  const isoMatch = /^(\d{4})-(\d{2})/.exec(rawDate);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}`;
  }

  const ts = plan.updatedAt?.toDate?.() ?? plan.createdAt?.toDate?.();
  if (ts instanceof Date && !Number.isNaN(ts.getTime())) {
    return `${ts.getFullYear()}-${String(ts.getMonth() + 1).padStart(2, '0')}`;
  }

  return getCurrentMonthRef();
}

export function getMonthlyReportDatasets(
  plans: TiPlan[],
  monthRef: string,
  includeSolutionsInDone: boolean
): {
  donePlans: TiPlan[];
  scheduledPlans: TiPlan[];
} {
  const activePlans = plans.filter((p) => p.status !== 'arquivado');

  // PDF 1: Tudo que foi feito no mês (status concluido)
  const donePlans = activePlans.filter((p) => {
    if (p.status !== 'concluido') return false;
    if (!includeSolutionsInDone && p.category !== 'planejamento_mensal' && p.category !== 'planejamento') {
      return false;
    }
    return extractPlanMonthRef(p) === monthRef;
  });

  // PDF 2: Tudo que estava programado para o mês (planejamento mensal + planejamentos do mês)
  const scheduledPlans = activePlans.filter((p) => {
    if (extractPlanMonthRef(p) !== monthRef) return false;
    if (p.monthRef && p.monthRef.trim() === monthRef) return true;
    return p.category === 'planejamento_mensal' || p.category === 'planejamento';
  });

  const priorityRank: Record<PlanPriority, number> = { alta: 0, media: 1, baixa: 2 };
  const unitRank: Record<PlanUnit, number> = { JAG: 0, LIM: 1, AMBAS: 2 };

  const sortFn = (a: TiPlan, b: TiPlan) => {
    const ua = unitRank[a.unit] ?? 9;
    const ub = unitRank[b.unit] ?? 9;
    if (ua !== ub) return ua - ub;
    const pa = priorityRank[a.priority] ?? 9;
    const pb = priorityRank[b.priority] ?? 9;
    if (pa !== pb) return pa - pb;
    return a.title.localeCompare(b.title, 'pt-BR');
  };

  return {
    donePlans: [...donePlans].sort(sortFn),
    scheduledPlans: [...scheduledPlans].sort(sortFn),
  };
}

interface KpiCardSpec {
  label: string;
  value: string;
  accentRgb: [number, number, number];
}

function drawReportHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  monthLabel: string,
  accentRgb: [number, number, number]
): number {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Dark Navy Executive Banner
  doc.setFillColor(13, 20, 36);
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Subtle top accent bar
  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.rect(0, 0, pageWidth, 1.4, 'F');

  // Crisp bottom accent stripe
  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.rect(0, 28, pageWidth, 1.4, 'F');

  // Left brand & report title
  doc.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('MERI POBO AGROPECUÁRIA LTDA  ·  CENTRAL DE TI', 12, 8.5);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(title, 12, 16.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(186, 198, 214);
  doc.text(subtitle, 12, 23);

  // Right metadata pill box
  const badgeW = 68;
  const badgeX = pageWidth - 12 - badgeW;
  doc.setFillColor(23, 33, 56);
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.25);
  doc.roundedRect(badgeX, 5.5, badgeW, 18, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(`COMPETÊNCIA: ${monthLabel.toUpperCase()}`, badgeX + badgeW / 2, 12.5, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(`Emitido em ${new Date().toLocaleString('pt-BR')}`, badgeX + badgeW / 2, 19, {
    align: 'center',
  });

  return 34.5;
}

function drawKpiCardsRow(
  doc: jsPDF,
  y: number,
  cards: KpiCardSpec[],
  progressPct?: number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 12;
  const totalW = pageWidth - marginX * 2;
  const gap = 4;
  const cardH = 17;
  const cardW = (totalW - gap * (cards.length - 1)) / cards.length;

  cards.forEach((card, idx) => {
    const x = marginX + idx * (cardW + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(219, 227, 238);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');

    // Left vertical accent indicator
    doc.setFillColor(card.accentRgb[0], card.accentRgb[1], card.accentRgb[2]);
    doc.roundedRect(x, y, 1.8, cardH, 1, 1, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label.toUpperCase(), x + 5.2, y + 6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(15, 23, 42);
    doc.text(card.value, x + 5.2, y + 13.5);
  });

  if (typeof progressPct === 'number') {
    const barY = y + cardH + 3.5;
    doc.setFillColor(226, 232, 240);
    doc.roundedRect(marginX, barY, totalW, 3.2, 1.5, 1.5, 'F');

    const filledW = Math.max(0, Math.min(totalW, (totalW * progressPct) / 100));
    if (filledW > 0) {
      doc.setFillColor(16, 185, 129);
      doc.roundedRect(marginX, barY, Math.max(3, filledW), 3.2, 1.5, 1.5, 'F');
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Progresso de execução do mês: ${progressPct}% concluído`, marginX, barY + 7.2);
    return barY + 10.5;
  }

  return y + cardH + 5;
}

function drawSectionHeading(
  doc: jsPDF,
  y: number,
  title: string,
  accentRgb: [number, number, number]
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(241, 245, 249);
  doc.rect(12, y, pageWidth - 24, 7.5, 'F');
  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.rect(12, y, 2.5, 7.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 17, y + 5.2);
  return y + 10;
}

function drawPageFooters(doc: jsPDF) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(12, pageHeight - 12, pageWidth - 12, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Meri Pobo Agropecuária Ltda  ·  Relatório Automático do Departamento de TI',
      12,
      pageHeight - 7.2
    );
    doc.setFont('helvetica', 'bold');
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - 12, pageHeight - 7.2, { align: 'right' });
  }
}

export function generateDoneReportPdf(params: {
  monthRef: string;
  donePlans: TiPlan[];
  ticketOsItems?: SelectedTicketOsReportItem[];
  planAttachmentsById?: Record<string, PdfPlanAttachmentMedia[]>;
}): GeneratedPdfResult {
  const { monthRef, donePlans, ticketOsItems = [], planAttachmentsById = {} } = params;
  const monthLabel = formatMonthRefLabel(monthRef);
  const slug = formatMonthRefSlug(monthRef);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  const hasOsItems = ticketOsItems.length > 0;
  const yStart = drawReportHeader(
    doc,
    hasOsItems
      ? 'RELATÓRIO DE MANUTENÇÕES E OS REALIZADAS (O QUE FOI FEITO)'
      : 'RELATÓRIO DE MANUTENÇÕES REALIZADAS (O QUE FOI FEITO)',
    hasOsItems
      ? 'Consolidado executivo de manutenções executadas e ordens de serviço de TI'
      : 'Consolidado executivo de manutenções executadas pelo Departamento de TI',
    monthLabel,
    [16, 185, 129]
  );

  const jagCount =
    donePlans.filter((p) => p.unit === 'JAG').length +
    ticketOsItems.filter((i) => i.ticket.unit === 'JAG').length;
  const limCount =
    donePlans.filter((p) => p.unit === 'LIM').length +
    ticketOsItems.filter((i) => i.ticket.unit === 'LIM').length;
  const ambasCount =
    donePlans.filter((p) => p.unit === 'AMBAS').length +
    ticketOsItems.filter((i) => i.ticket.unit === 'AMBAS').length;

  const kpiCards: KpiCardSpec[] = [
    { label: 'Manutenções Executadas', value: String(donePlans.length), accentRgb: [16, 185, 129] },
    ...(hasOsItems
      ? [{ label: 'Ordens de Serviço (OS)', value: String(ticketOsItems.length), accentRgb: [217, 119, 6] as [number, number, number] }]
      : []),
    { label: 'MP Jaguaruana', value: String(jagCount), accentRgb: [14, 165, 233] },
    { label: 'MP Limoeiro', value: String(limCount), accentRgb: [99, 102, 241] },
    { label: 'Ambas Unidades', value: String(ambasCount), accentRgb: [100, 116, 139] },
  ];

  let nextSectionY = drawKpiCardsRow(doc, yStart, kpiCards);

  if (donePlans.length === 0 && ticketOsItems.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Nenhuma manutenção selecionada para ${monthLabel}.`,
      12,
      nextSectionY + 10
    );
  }

  if (donePlans.length > 0) {
    nextSectionY = drawSectionHeading(
      doc,
      nextSectionY,
      `1. MANUTENÇÕES REALIZADAS (${donePlans.length})`,
      [16, 185, 129]
    );

    autoTable(doc, {
      startY: nextSectionY,
      margin: { left: 12, right: 12, bottom: 16 },
      head: [[
        '#',
        'Unidade',
        'Tipo',
        'Manutenção / Atividade',
        'Cenário / Escopo',
        'O que Foi Feito',
        'Responsável',
        'Início / Término Previsto',
      ]],
      body: donePlans.map((p, idx) => [
        String(idx + 1),
        UNIT_NAMES[p.unit] || p.unit,
        CATEGORY_NAMES[p.category] || p.category,
        p.title,
        p.problemDescription || '—',
        p.solutionDetails || 'Finalizado conforme programado.',
        p.responsible || 'Equipe TI',
        formatTargetDateForPdfCell(p.targetDate, monthLabel),
      ]),
      styles: {
        font: 'helvetica',
        fontSize: 8.3,
        cellPadding: { top: 3.2, right: 2.8, bottom: 3.2, left: 2.8 },
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.22,
        valign: 'top',
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.2,
        cellPadding: { top: 3.4, right: 2.6, bottom: 3.4, left: 2.6 },
        valign: 'middle',
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      // Total width = 273mm (297mm A4 landscape - 24mm margins)
      columnStyles: {
        0: { cellWidth: 9, halign: 'center' },
        1: { cellWidth: 35 },
        2: { cellWidth: 24 },
        3: { cellWidth: 42, fontStyle: 'bold', textColor: [15, 23, 42] },
        4: { cellWidth: 46 },
        5: { cellWidth: 57 },
        6: { cellWidth: 28 },
        7: { cellWidth: 32, halign: 'center' },
      },
    });

    const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
    nextSectionY = (lastY ?? nextSectionY + 20) + 8;
  }

  if (ticketOsItems.length > 0) {
    if (nextSectionY > doc.internal.pageSize.getHeight() - 42) {
      doc.addPage();
      nextSectionY = 16;
    }

    nextSectionY = drawSectionHeading(
      doc,
      nextSectionY,
      `${donePlans.length > 0 ? '2. ' : ''}ORDENS DE SERVIÇO DE ATENDIMENTO TI (${ticketOsItems.length})`,
      [217, 119, 6]
    );

    const ticketStatusLabel = (status: TiTicket['status']) => {
      if (status === 'resolvido') return 'Finalizado';
      if (status === 'aguardando_usuario') return 'Aguardando Outros Setores';
      if (status === 'cancelado') return 'Cancelado';
      return 'Andamento';
    };

    autoTable(doc, {
      startY: nextSectionY,
      margin: { left: 12, right: 12, bottom: 16 },
      head: [[
        'Código OS',
        'Unidade / Setor',
        'Solicitante',
        'Atendimento / Título',
        'O que Foi Feito (Relatório da OS)',
        'Responsável TI',
        'Status',
      ]],
      body: ticketOsItems.map(({ osCode, ticket }) => [
        osCode,
        `${UNIT_NAMES[ticket.unit] || ticket.unit}${ticket.sector ? ` · ${ticket.sector}` : ''}`,
        ticket.requesterName || 'Colaborador',
        ticket.title,
        ticket.internalReport || ticket.resolution || ticket.description || '—',
        ticket.assignedTo || 'Equipe TI',
        ticketStatusLabel(ticket.status),
      ]),
      styles: {
        font: 'helvetica',
        fontSize: 8.3,
        cellPadding: { top: 3.2, right: 2.8, bottom: 3.2, left: 2.8 },
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.22,
        valign: 'top',
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [180, 83, 9],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.2,
        cellPadding: { top: 3.4, right: 2.6, bottom: 3.4, left: 2.6 },
        valign: 'middle',
      },
      alternateRowStyles: {
        fillColor: [255, 251, 235],
      },
      // Total width = 273mm
      columnStyles: {
        0: { cellWidth: 22, halign: 'center', fontStyle: 'bold', textColor: [146, 64, 14] },
        1: { cellWidth: 42 },
        2: { cellWidth: 30 },
        3: { cellWidth: 46, fontStyle: 'bold', textColor: [15, 23, 42] },
        4: { cellWidth: 76 },
        5: { cellWidth: 31 },
        6: { cellWidth: 26, halign: 'center', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 6) {
          const val = String(data.cell.raw || '');
          if (val === 'Finalizado') {
            data.cell.styles.textColor = [5, 150, 105];
          } else if (val === 'Aguardando Outros Setores') {
            data.cell.styles.textColor = [194, 65, 12];
          } else if (val === 'Andamento') {
            data.cell.styles.textColor = [2, 132, 199];
          }
        }
      },
    });
    const lastOsY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
    nextSectionY = (lastOsY ?? nextSectionY + 20) + 8;
  }

  // Photographic and video evidence section for maintenances that have attachments
  const plansWithEvidence = donePlans.filter(
    (p) => Array.isArray(planAttachmentsById[p.id]) && planAttachmentsById[p.id].length > 0
  );
  if (plansWithEvidence.length > 0) {
    const pageHeight = doc.internal.pageSize.getHeight();
    const pageWidth = doc.internal.pageSize.getWidth();
    const marginX = 12;
    const usableW = pageWidth - marginX * 2;
    const colGap = 6;
    const cardW = (usableW - colGap) / 2;
    const imgMaxH = 62;
    const cardHeaderH = 9;
    const sectionHeadingNum =
      1 + (donePlans.length > 0 ? 1 : 0) + (ticketOsItems.length > 0 ? 1 : 0);

    if (nextSectionY > pageHeight - 40) {
      doc.addPage();
      nextSectionY = 16;
    }

    nextSectionY = drawSectionHeading(
      doc,
      nextSectionY,
      `${donePlans.length > 0 || ticketOsItems.length > 0 ? `${sectionHeadingNum}. ` : ''}EVIDÊNCIAS FOTOGRÁFICAS E VÍDEOS`,
      [14, 165, 233]
    );

    for (const plan of plansWithEvidence) {
      const items = planAttachmentsById[plan.id] || [];
      const photos = items.filter((a) => a.kind === 'image' && a.jpegDataUrl);
      const videos = items.filter((a) => a.kind === 'video');

      if (nextSectionY > pageHeight - 36) {
        doc.addPage();
        nextSectionY = 16;
      }

      doc.setFillColor(241, 245, 249);
      doc.roundedRect(marginX, nextSectionY, usableW, 8.5, 1.4, 1.4, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      const headingLabel = `${plan.title} — ${UNIT_NAMES[plan.unit] || plan.unit} (${photos.length} foto(s)${videos.length > 0 ? `, ${videos.length} vídeo(s)` : ''})`;
      doc.text(doc.splitTextToSize(headingLabel, usableW - 6)[0] || plan.title, marginX + 3, nextSectionY + 5.7);
      nextSectionY += 11.5;

      // 2-column photo grid preserving original aspect ratio
      for (let i = 0; i < photos.length; i += 2) {
        const pair = photos.slice(i, i + 2);
        const rowH = imgMaxH + cardHeaderH + 4;
        if (nextSectionY + rowH > pageHeight - 18) {
          doc.addPage();
          nextSectionY = 16;
        }
        pair.forEach((photo, colIdx) => {
          const x = marginX + colIdx * (cardW + colGap);
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.25);
          doc.setFillColor(255, 255, 255);
          doc.roundedRect(x, nextSectionY, cardW, rowH, 1.4, 1.4, 'FD');

          const boxW = cardW - 4;
          const boxH = imgMaxH;
          const natW = photo.width || 4;
          const natH = photo.height || 3;
          const scale = Math.min(boxW / natW, boxH / natH);
          const drawW = natW * scale;
          const drawH = natH * scale;
          const drawX = x + 2 + (boxW - drawW) / 2;
          const drawY = nextSectionY + 2 + (boxH - drawH) / 2;

          try {
            if (photo.jpegDataUrl) {
              doc.addImage(photo.jpegDataUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
            }
          } catch {
            doc.setFont('helvetica', 'italic');
            doc.setFontSize(7.5);
            doc.setTextColor(100, 116, 139);
            doc.text('Imagem indisponível', x + cardW / 2, nextSectionY + rowH / 2, { align: 'center' });
          }

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.setTextColor(71, 85, 105);
          const caption = `Foto ${i + colIdx + 1}: ${photo.fileName}`;
          doc.text(doc.splitTextToSize(caption, cardW - 6)[0] || caption, x + 3, nextSectionY + imgMaxH + 7);
        });
        nextSectionY += rowH + 4;
      }

      if (videos.length > 0) {
        if (nextSectionY > pageHeight - 24) {
          doc.addPage();
          nextSectionY = 16;
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        doc.text('Vídeos vinculados:', marginX + 2, nextSectionY + 3.5);
        nextSectionY += 5.5;

        for (const vid of videos) {
          if (nextSectionY > pageHeight - 18) {
            doc.addPage();
            nextSectionY = 16;
          }
          const sizeTxt = formatBytesShort(vid.sizeBytes);
          const label = `• ${vid.fileName}${sizeTxt ? ` (${sizeTxt})` : ''}`;
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.8);
          if (vid.storageType === 'storage' && /^https?:\/\//i.test(vid.url)) {
            doc.setTextColor(2, 132, 199);
            doc.textWithLink(`${label} — Clique para abrir o vídeo`, marginX + 4, nextSectionY + 3.2, {
              url: vid.url,
            });
          } else {
            doc.setTextColor(71, 85, 105);
            doc.text(`${label} — Enviado em anexo no e-mail`, marginX + 4, nextSectionY + 3.2);
          }
          nextSectionY += 5;
        }
        nextSectionY += 3;
      }

      nextSectionY += 2;
    }
  }

  drawPageFooters(doc);

  const arrayBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return {
    filename: hasOsItems
      ? `MeriPobo_TI_Manutencoes_OS_${slug}.pdf`
      : `MeriPobo_TI_Manutencoes_${slug}.pdf`,
    bytes,
    blob,
  };
}

export function generateScheduledReportPdf(params: {
  monthRef: string;
  scheduledPlans: TiPlan[];
}): GeneratedPdfResult {
  const { monthRef, scheduledPlans } = params;
  const monthLabel = formatMonthRefLabel(monthRef);
  const slug = formatMonthRefSlug(monthRef);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  const yStart = drawReportHeader(
    doc,
    'PROGRAMAÇÃO MENSAL DE MANUTENÇÕES (CRONOGRAMA DO MÊS)',
    'Acompanhamento completo de manutenções e demandas previstas no mês',
    monthLabel,
    [245, 158, 11]
  );

  const doneCount = scheduledPlans.filter((p) => p.status === 'concluido').length;
  const inProgCount = scheduledPlans.filter((p) => p.status === 'em_andamento').length;
  const pendingCount = scheduledPlans.filter((p) => p.status === 'pendente').length;
  const pct =
    scheduledPlans.length > 0
      ? Math.round((doneCount / scheduledPlans.length) * 100)
      : 0;

  const nextY = drawKpiCardsRow(
    doc,
    yStart,
    [
      { label: 'Total Programado', value: String(scheduledPlans.length), accentRgb: [15, 23, 42] },
      { label: 'Finalizados', value: `${doneCount} (${pct}%)`, accentRgb: [16, 185, 129] },
      { label: 'Em Andamento', value: String(inProgCount), accentRgb: [2, 132, 199] },
      { label: 'Pendentes', value: String(pendingCount), accentRgb: [245, 158, 11] },
    ],
    pct
  );

  if (scheduledPlans.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Nenhuma manutenção mensal foi programada para ${monthLabel}.`,
      12,
      nextY + 10
    );
  } else {
    autoTable(doc, {
      startY: nextY,
      margin: { left: 12, right: 12, bottom: 16 },
      head: [[
        '#',
        'Unidade',
        'Prioridade',
        'Status Atual',
        'O que Estava Programado',
        'Detalhamento / O que Fazer',
        'O que Foi Feito / Observação',
        'Responsável',
        'Início / Término Previsto',
      ]],
      body: scheduledPlans.map((p, idx) => [
        String(idx + 1),
        UNIT_NAMES[p.unit] || p.unit,
        PRIORITY_NAMES[p.priority] || p.priority,
        STATUS_NAMES[p.status] || p.status,
        p.title,
        p.problemDescription || '—',
        p.solutionDetails || '—',
        p.responsible || 'Equipe TI',
        formatTargetDateForPdfCell(p.targetDate, monthLabel),
      ]),
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: { top: 3.2, right: 2.6, bottom: 3.2, left: 2.6 },
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.22,
        valign: 'top',
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.1,
        cellPadding: { top: 3.4, right: 2.4, bottom: 3.4, left: 2.4 },
        valign: 'middle',
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      // Total width = 273mm — every header word ("Prioridade", "Responsável") stays unbroken on 1 line
      columnStyles: {
        0: { cellWidth: 9, halign: 'center' },
        1: { cellWidth: 34 },
        2: { cellWidth: 23, halign: 'center' },
        3: { cellWidth: 25, halign: 'center' },
        4: { cellWidth: 39, fontStyle: 'bold', textColor: [15, 23, 42] },
        5: { cellWidth: 42 },
        6: { cellWidth: 43 },
        7: { cellWidth: 27 },
        8: { cellWidth: 31, halign: 'center' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 2) {
          const val = String(data.cell.raw || '');
          if (val === 'Alta') {
            data.cell.styles.textColor = [185, 28, 28];
            data.cell.styles.fontStyle = 'bold';
          } else if (val === 'Média') {
            data.cell.styles.textColor = [180, 83, 9];
            data.cell.styles.fontStyle = 'bold';
          }
        }
        if (data.section === 'body' && data.column.index === 3) {
          const val = String(data.cell.raw || '');
          if (val === 'Finalizado') {
            data.cell.styles.fillColor = [236, 253, 245];
            data.cell.styles.textColor = [5, 150, 105];
            data.cell.styles.fontStyle = 'bold';
          } else if (val === 'Em Andamento') {
            data.cell.styles.fillColor = [240, 249, 255];
            data.cell.styles.textColor = [2, 132, 199];
            data.cell.styles.fontStyle = 'bold';
          } else if (val === 'Pendente') {
            data.cell.styles.fillColor = [255, 251, 235];
            data.cell.styles.textColor = [180, 83, 9];
            data.cell.styles.fontStyle = 'bold';
          }
        }
      },
    });
  }

  drawPageFooters(doc);

  const arrayBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return {
    filename: `MeriPobo_TI_Programado_${slug}.pdf`,
    bytes,
    blob,
  };
}

export function downloadPdfBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
