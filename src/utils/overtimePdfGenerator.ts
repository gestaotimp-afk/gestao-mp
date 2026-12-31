import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  buildOvertimeEntryId,
  buildPeriodSummary,
  computeEmployeeMonthTotals,
  computeRowOvertime,
  formatMinutesHHMM,
  getDayMeta,
  OVERTIME_EMPLOYEES,
  type OvertimeEmployeeDef,
  type OvertimeMonthDef,
  type TiOvertimeEntry,
} from '../services/tiOvertimeService';
import type { GeneratedPdfResult } from './plansPdfGenerator';

function sanitizePdfText(text: string): string {
  return (text || '')
    .replace(/[\u{1F000}-\u{1FFFF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function addSingleEmployeeSheetPage(
  doc: jsPDF,
  monthDef: OvertimeMonthDef,
  employee: OvertimeEmployeeDef,
  entriesByKey: Record<string, TiOvertimeEntry>
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Top Navy Header with indigo accent stripe
  doc.setFillColor(15, 36, 62);
  doc.rect(0, 0, pageWidth, 21.5, 'F');
  doc.setFillColor(79, 70, 229);
  doc.rect(0, 21.5, pageWidth, 1.1, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('CONTROLE DE HORAS EXTRAS / BANCO DE HORAS — T.I', 10, 9.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Meri Pobo Agropecuária Ltda  ·  Competência: ${monthDef.label} (${monthDef.periodLabel})`,
    10,
    16.2
  );

  // Employee Bar
  doc.setFillColor(232, 240, 252);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.roundedRect(10, 24.5, pageWidth - 20, 8.2, 1.2, 1.2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.4);
  doc.text(`FUNCIONÁRIO: ${employee.fullName.toUpperCase()}`, 13, 29.8);
  doc.text(`CARGO: ${employee.role}`, pageWidth - 13, 29.8, { align: 'right' });

  const totals = computeEmployeeMonthTotals(monthDef, employee.id, entriesByKey);

  const rows: Array<Array<string>> = [];
  const rowIsSunday: boolean[] = [];

  for (let day = 1; day <= monthDef.daysInMonth; day++) {
    const entryId = buildOvertimeEntryId(monthDef.monthRef, employee.id, day);
    const entry = entriesByKey[entryId];
    const meta = getDayMeta(monthDef.year, monthDef.month, day);
    const stats = computeRowOvertime(monthDef.year, monthDef.month, day, entry);
    rowIsSunday.push(meta.isSunday);

    const hasValues = stats.totalMin > 0 || Boolean(entry?.compensations);
    rows.push([
      meta.weekdayLabel,
      meta.dateFormatted,
      entry?.entrada1 || '',
      entry?.saida1 || '',
      entry?.entrada2 || '',
      entry?.saida2 || '',
      hasValues && stats.he50Min > 0 ? formatMinutesHHMM(stats.he50Min) : '',
      hasValues && stats.he100Min > 0 ? formatMinutesHHMM(stats.he100Min) : '',
      hasValues && stats.adicNoturnoMin > 0
        ? formatMinutesHHMM(stats.adicNoturnoMin)
        : '',
      hasValues && stats.totalMin > 0 ? formatMinutesHHMM(stats.totalMin) : '',
      sanitizePdfText(entry?.compensations || ''),
    ]);
  }

  // Totals Footer Row inside table
  rows.push([
    'TOTAL',
    monthDef.shortLabel,
    '',
    '',
    '',
    '',
    formatMinutesHHMM(totals.he50Min),
    formatMinutesHHMM(totals.he100Min),
    formatMinutesHHMM(totals.adicNoturnoMin),
    formatMinutesHHMM(totals.totalMin),
    `${totals.daysWithHours} dia(s) com registro`,
  ]);

  const totalRowIdx = rows.length - 1;

  autoTable(doc, {
    startY: 34.5,
    margin: { left: 10, right: 10, bottom: 26 },
    head: [[
      'Dia',
      'Data',
      'Entrada 1',
      'Saída 1',
      'Entrada 2',
      'Saída 2',
      'HE 50%',
      'HE 100%',
      'Adic. Not.',
      'Total',
      'Descrição Compensações',
    ]],
    body: rows,
    styles: {
      font: 'helvetica',
      fontSize: 6.9,
      cellPadding: { top: 1.05, right: 1.3, bottom: 1.05, left: 1.3 },
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.16,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [30, 58, 95],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 6.9,
      halign: 'center',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 18, halign: 'center' },
      2: { cellWidth: 14, halign: 'center' },
      3: { cellWidth: 13, halign: 'center' },
      4: { cellWidth: 14, halign: 'center' },
      5: { cellWidth: 13, halign: 'center' },
      6: { cellWidth: 13, halign: 'center' },
      7: { cellWidth: 13, halign: 'center' },
      8: { cellWidth: 14, halign: 'center' },
      9: { cellWidth: 13, halign: 'center', fontStyle: 'bold' },
      10: { cellWidth: 'auto', halign: 'left' },
    },
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      if (data.row.index === totalRowIdx) {
        data.cell.styles.fillColor = [15, 36, 62];
        data.cell.styles.textColor = [255, 255, 255];
        data.cell.styles.fontStyle = 'bold';
        return;
      }
      if (rowIsSunday[data.row.index]) {
        if (data.column.index === 0) {
          data.cell.styles.fillColor = [254, 202, 202];
          data.cell.styles.textColor = [153, 27, 27];
          data.cell.styles.fontStyle = 'bold';
        } else {
          data.cell.styles.fillColor = [254, 242, 242];
        }
      } else if (data.column.index === 9 && String(data.cell.raw || '').trim()) {
        data.cell.styles.fillColor = [236, 253, 245];
        data.cell.styles.textColor = [22, 101, 52];
      }
    },
  });

  // Signature block fixed neatly at bottom of the single page
  const sigY = pageHeight - 16;
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.35);
  doc.line(16, sigY, 94, sigY);
  doc.line(pageWidth - 94, sigY, pageWidth - 16, sigY);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Encarregado', 55, sigY + 4.3, { align: 'center' });
  doc.text('Gerente', pageWidth - 55, sigY + 4.3, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Emitido em ${new Date().toLocaleDateString('pt-BR')}  ·  Meri Pobo Central de TI`,
    pageWidth / 2,
    pageHeight - 5.5,
    { align: 'center' }
  );
}

export function generateEmployeeMonthOvertimePdf(params: {
  monthDef: OvertimeMonthDef;
  employee: OvertimeEmployeeDef;
  entriesByKey: Record<string, TiOvertimeEntry>;
}): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
  addSingleEmployeeSheetPage(
    doc,
    params.monthDef,
    params.employee,
    params.entriesByKey
  );

  const ab = doc.output('arraybuffer') as ArrayBuffer;
  const bytes = new Uint8Array(ab);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const slugName = params.employee.shortName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Banco_Horas_${slugName}_${params.monthDef.monthRef}.pdf`;

  return { filename, bytes, blob };
}

export function generateMonthAllEmployeesPdf(params: {
  monthDef: OvertimeMonthDef;
  entriesByKey: Record<string, TiOvertimeEntry>;
}): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
  OVERTIME_EMPLOYEES.forEach((emp, idx) => {
    if (idx > 0) doc.addPage('a4', 'p');
    addSingleEmployeeSheetPage(doc, params.monthDef, emp, params.entriesByKey);
  });

  const ab = doc.output('arraybuffer') as ArrayBuffer;
  const bytes = new Uint8Array(ab);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const filename = `Banco_Horas_Equipe_TI_${params.monthDef.monthRef}.pdf`;

  return { filename, bytes, blob };
}

export function generateOvertimeSummaryPdf(params: {
  periodTitle: string;
  months: OvertimeMonthDef[];
  entriesByKey: Record<string, TiOvertimeEntry>;
  includeMonthSheetsWithHours?: boolean;
}): GeneratedPdfResult {
  const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const summary = buildPeriodSummary(params.months, params.entriesByKey);

  // Executive Navy Banner + Indigo Accent
  doc.setFillColor(15, 36, 62);
  doc.rect(0, 0, pageWidth, 24, 'F');
  doc.setFillColor(79, 70, 229);
  doc.rect(0, 24, pageWidth, 1.3, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(
    `RESUMO GERAL — HORAS EXTRAS FORA DO CARTÃO  |  ${params.periodTitle.toUpperCase()}`,
    pageWidth / 2,
    10.5,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Meri Pobo Agropecuária Ltda  ·  Departamento de T.I  ·  Emitido em ${new Date().toLocaleDateString('pt-BR')}`,
    pageWidth / 2,
    18,
    { align: 'center' }
  );

  // KPI Cards across top (273mm wide)
  const kpiCards: Array<{ label: string; value: string; accent: [number, number, number] }> = [
    {
      label: 'Total Geral Equipe',
      value: formatMinutesHHMM(summary.grandTotals.totalMin),
      accent: [79, 70, 229],
    },
    {
      label: 'HE 50% (Período)',
      value: formatMinutesHHMM(summary.grandTotals.he50Min),
      accent: [14, 165, 233],
    },
    {
      label: 'HE 100% (Período)',
      value: formatMinutesHHMM(summary.grandTotals.he100Min),
      accent: [217, 119, 6],
    },
    {
      label: 'Adic. Noturno Red.',
      value: formatMinutesHHMM(summary.grandTotals.adicNoturnoMin),
      accent: [16, 185, 129],
    },
    {
      label: 'Meses c/ Registro',
      value: `${summary.monthsWithHoursCount} / ${params.months.length}`,
      accent: [100, 116, 139],
    },
  ];
  const marginX = 12;
  const totalKpiW = pageWidth - marginX * 2;
  const kpiGap = 4;
  const kpiW = (totalKpiW - kpiGap * (kpiCards.length - 1)) / kpiCards.length;
  const kpiY = 28;
  kpiCards.forEach((c, idx) => {
    const x = marginX + idx * (kpiW + kpiGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(219, 227, 238);
    doc.setLineWidth(0.28);
    doc.roundedRect(x, kpiY, kpiW, 14.5, 1.8, 1.8, 'FD');
    doc.setFillColor(c.accent[0], c.accent[1], c.accent[2]);
    doc.roundedRect(x, kpiY, 1.6, 14.5, 0.8, 0.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(c.label.toUpperCase(), x + 4.8, kpiY + 5.2);
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    doc.text(c.value, x + 4.8, kpiY + 11.8);
  });

  // Section 1 Title
  const sec1Y = kpiY + 18;
  doc.setFillColor(219, 234, 254);
  doc.rect(12, sec1Y, pageWidth - 24, 6.8, 'F');
  doc.setTextColor(15, 36, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(
    `CONSOLIDADO POR FUNCIONÁRIO (${params.periodTitle.toUpperCase()})`,
    15,
    sec1Y + 4.8
  );

  const empBody = OVERTIME_EMPLOYEES.map((emp) => {
    const t = summary.byEmployee[emp.id];
    return [
      emp.fullName.toUpperCase(),
      emp.role,
      formatMinutesHHMM(t.he50Min),
      formatMinutesHHMM(t.he100Min),
      formatMinutesHHMM(t.adicNoturnoMin),
      formatMinutesHHMM(t.totalMin),
    ];
  });
  empBody.push([
    `TOTAL GERAL (${params.periodTitle.toUpperCase()})`,
    '',
    formatMinutesHHMM(summary.grandTotals.he50Min),
    formatMinutesHHMM(summary.grandTotals.he100Min),
    formatMinutesHHMM(summary.grandTotals.adicNoturnoMin),
    formatMinutesHHMM(summary.grandTotals.totalMin),
  ]);

  autoTable(doc, {
    startY: sec1Y + 7.5,
    margin: { left: 12, right: 12 },
    head: [[
      'Funcionário',
      'Cargo',
      'HE 50% (Período)',
      'HE 100% (Período)',
      'Adic. Noturno Red.',
      'Total HE (Período)',
    ]],
    body: empBody,
    styles: {
      font: 'helvetica',
      fontSize: 8.3,
      cellPadding: 2.3,
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [30, 58, 95],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 92, halign: 'left', fontStyle: 'bold' },
      1: { cellWidth: 26, halign: 'center' },
      2: { halign: 'center' },
      3: { halign: 'center' },
      4: { halign: 'center' },
      5: { halign: 'center', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === empBody.length - 1) {
        data.cell.styles.fillColor = [15, 36, 62];
        data.cell.styles.textColor = [255, 255, 255];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  const firstTableEndY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 90;

  // Section 2 Title
  const sec2Y = firstTableEndY + 5;
  doc.setFillColor(219, 234, 254);
  doc.rect(12, sec2Y, pageWidth - 24, 6.8, 'F');
  doc.setTextColor(15, 36, 62);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('RESUMO MENSAL POR COMPETÊNCIA (SOMA AUTOMÁTICA DAS FOLHAS MENSAIS)', 15, sec2Y + 4.8);

  const monthBody = summary.byMonth.map((row) => [
    row.monthDef.label,
    row.monthDef.periodLabel,
    formatMinutesHHMM(row.byEmployee.jose_james.totalMin),
    formatMinutesHHMM(row.byEmployee.hugo_silva.totalMin),
    formatMinutesHHMM(row.byEmployee.antonio_lucas.totalMin),
    formatMinutesHHMM(row.teamTotals.he50Min),
    formatMinutesHHMM(row.teamTotals.he100Min),
    formatMinutesHHMM(row.teamTotals.adicNoturnoMin),
    formatMinutesHHMM(row.teamTotals.totalMin),
    row.activeEmployeeNames.length > 0
      ? row.activeEmployeeNames.join(', ')
      : '—',
  ]);

  monthBody.push([
    `TOTAL ACUMULADO (${params.periodTitle.toUpperCase()})`,
    '',
    formatMinutesHHMM(summary.byEmployee.jose_james.totalMin),
    formatMinutesHHMM(summary.byEmployee.hugo_silva.totalMin),
    formatMinutesHHMM(summary.byEmployee.antonio_lucas.totalMin),
    formatMinutesHHMM(summary.grandTotals.he50Min),
    formatMinutesHHMM(summary.grandTotals.he100Min),
    formatMinutesHHMM(summary.grandTotals.adicNoturnoMin),
    formatMinutesHHMM(summary.grandTotals.totalMin),
    `${summary.monthsWithHoursCount} mês(es) c/ HE`,
  ]);

  autoTable(doc, {
    startY: sec2Y + 7.5,
    margin: { left: 12, right: 12, bottom: 12 },
    head: [[
      'Competência',
      'Período',
      'James (Total HE)',
      'Hugo (Total HE)',
      'Lucas (Total HE)',
      'HE 50% (Equipe)',
      'HE 100% (Equipe)',
      'Adic. Noturno (Equipe)',
      'Total HE Mês',
      'Com Horas no Mês',
    ]],
    body: monthBody,
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 1.5,
      lineColor: [203, 213, 225],
      lineWidth: 0.18,
    },
    headStyles: {
      fillColor: [30, 58, 95],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
      fontSize: 7.4,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 33, halign: 'left', fontStyle: 'bold' },
      1: { cellWidth: 26, halign: 'center' },
      2: { halign: 'center' },
      3: { halign: 'center' },
      4: { halign: 'center' },
      5: { halign: 'center' },
      6: { halign: 'center' },
      7: { halign: 'center' },
      8: { halign: 'center', fontStyle: 'bold' },
      9: { halign: 'center' },
    },
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      if (data.row.index === monthBody.length - 1) {
        data.cell.styles.fillColor = [15, 36, 62];
        data.cell.styles.textColor = [255, 255, 255];
        data.cell.styles.fontStyle = 'bold';
        return;
      }
      if (data.column.index >= 2 && data.column.index <= 4) {
        const text = String(data.cell.raw || '0:00');
        if (text !== '0:00') {
          data.cell.styles.fillColor = [220, 252, 231];
          data.cell.styles.textColor = [22, 101, 52];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  // Optionally append every individual employee/month sheet that has overtime hours
  if (params.includeMonthSheetsWithHours) {
    for (const monthDef of params.months) {
      for (const emp of OVERTIME_EMPLOYEES) {
        const t = computeEmployeeMonthTotals(monthDef, emp.id, params.entriesByKey);
        if (t.totalMin > 0) {
          doc.addPage('a4', 'p');
          addSingleEmployeeSheetPage(doc, monthDef, emp, params.entriesByKey);
        }
      }
    }
  }

  const ab = doc.output('arraybuffer') as ArrayBuffer;
  const bytes = new Uint8Array(ab);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const cleanTitle = params.periodTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_');
  const prefix = params.includeMonthSheetsWithHours
    ? 'Resumo_Completo_Banco_Horas'
    : 'Resumo_Geral_Banco_Horas';
  const filename = `${prefix}_${cleanTitle}.pdf`;

  return { filename, bytes, blob };
}
