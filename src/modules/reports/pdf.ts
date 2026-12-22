import 'server-only';

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

import type { ReportDocument, ReportRow, ReportSection } from './document';
import { formatCell } from './format-cell';

/**
 * A report as a PDF (ADR-120), drawn with pdf-lib (approved for e-signatures, ADR-094) from the
 * same document the page shows. Text only, in the standard Helvetica fonts, so the file carries no
 * embedded fonts, scripts or links. Wide reports turn the page to landscape; column headings
 * repeat on every page, and every page says whose report it is and its page number.
 */

/** Rows a PDF carries; the CSV carries every row. */
export const PDF_ROW_LIMIT = 10_000;

const PORTRAIT: [number, number] = [595.28, 841.89];
const LANDSCAPE: [number, number] = [841.89, 595.28];
const MARGIN = 40;
const FOOTER = 28;
const SIZE = 8.5;
const LINE = 13;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.42, 0.42, 0.46);
const RULE = rgb(0.82, 0.82, 0.85);
const SHADE = rgb(0.95, 0.95, 0.96);
const NEGATIVE = rgb(0.7, 0.1, 0.1);

type Fonts = { regular: PDFFont; bold: PDFFont; supported: Set<number> };

/** Characters the standard fonts cannot draw become close equivalents or a question mark. */
function safe(fonts: Fonts, text: string): string {
  let out = '';
  for (const char of text.normalize('NFC')) {
    const code = char.codePointAt(0) ?? 63;
    if (code === 10 || code === 9) {
      out += ' ';
    } else if (fonts.supported.has(code)) {
      out += char;
    } else {
      const plain = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      out += plain.length === 1 && fonts.supported.has(plain.codePointAt(0) ?? 0) ? plain : '?';
    }
  }
  return out;
}

function fit(font: PDFFont, text: string, size: number, width: number): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (font.widthOfTextAtSize(`${text.slice(0, middle)}…`, size) <= width) low = middle;
    else high = middle - 1;
  }
  return `${text.slice(0, low)}…`;
}

function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.map((item) => fit(font, item, size, width));
}

class Writer {
  page!: PDFPage;
  y = 0;
  readonly pages: PDFPage[] = [];

  constructor(
    readonly pdf: PDFDocument,
    readonly fonts: Fonts,
    readonly size: [number, number],
  ) {
    this.addPage();
  }

  get width() {
    return this.size[0] - MARGIN * 2;
  }

  addPage() {
    this.page = this.pdf.addPage(this.size);
    this.pages.push(this.page);
    this.y = this.size[1] - MARGIN;
  }

  /** Room for `height` more points, else a new page (and `onBreak` draws the repeated heading). */
  ensure(height: number, onBreak?: () => void) {
    if (this.y - height < MARGIN + FOOTER) {
      this.addPage();
      onBreak?.();
    }
  }

  text(
    text: string,
    x: number,
    options: {
      size?: number;
      bold?: boolean;
      color?: ReturnType<typeof rgb>;
      width?: number;
      right?: boolean;
    } = {},
  ) {
    const size = options.size ?? SIZE;
    const font = options.bold ? this.fonts.bold : this.fonts.regular;
    let value = safe(this.fonts, text);
    if (options.width !== undefined) value = fit(font, value, size, options.width);
    const drawX =
      options.right && options.width !== undefined
        ? x + options.width - font.widthOfTextAtSize(value, size)
        : x;
    this.page.drawText(value, { x: drawX, y: this.y, size, font, color: options.color ?? INK });
  }

  paragraph(
    text: string,
    options: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {},
  ) {
    const size = options.size ?? SIZE;
    const font = options.bold ? this.fonts.bold : this.fonts.regular;
    for (const line of wrap(font, safe(this.fonts, text), size, this.width)) {
      this.ensure(size + 4);
      this.y -= size + 3;
      this.page.drawText(line, { x: MARGIN, y: this.y, size, font, color: options.color ?? INK });
    }
  }

  rule(color = RULE, thickness = 0.5) {
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: MARGIN + this.width, y: this.y },
      thickness,
      color,
    });
  }
}

/** Column widths: figures as wide as their widest value, the first text column takes the rest. */
function columnWidths(
  writer: Writer,
  section: ReportSection,
  rows: ReportRow[],
  currency: string,
): number[] {
  const { regular, bold } = writer.fonts;
  const natural = section.columns.map((column, index) => {
    let widest = bold.widthOfTextAtSize(safe(writer.fonts, column.label), SIZE);
    for (const row of rows.slice(0, 400)) {
      const text = safe(writer.fonts, formatCell(column.kind, row.cells[index] ?? null, currency));
      widest = Math.max(widest, regular.widthOfTextAtSize(text, SIZE));
    }
    return Math.min(widest + 10, column.kind === 'text' ? 220 : 110);
  });
  const flexible = section.columns.findIndex((column) => column.kind === 'text');
  const total = natural.reduce((sum, width) => sum + width, 0);
  if (flexible === -1 || total > writer.width) {
    const scale = writer.width / total;
    return natural.map((width) => width * Math.min(1, scale));
  }
  return natural.map((width, index) =>
    index === flexible ? width + (writer.width - total) : width,
  );
}

function drawSection(writer: Writer, section: ReportSection, rows: ReportRow[], currency: string) {
  const widths = columnWidths(writer, section, rows, currency);
  const header = () => {
    writer.y -= LINE;
    let x = MARGIN;
    section.columns.forEach((column, index) => {
      const width = (widths[index] ?? 40) - 6;
      writer.text(column.label, x + 3, {
        bold: true,
        color: MUTED,
        width,
        right: column.kind !== 'text',
      });
      x += widths[index] ?? 40;
    });
    writer.y -= 4;
    writer.rule();
  };

  writer.ensure(LINE * 4);
  writer.y -= 8;
  if (section.title) {
    writer.y -= LINE;
    writer.text(section.title, MARGIN, { size: 11, bold: true });
  }
  if (section.note) writer.paragraph(section.note, { color: MUTED });
  if (rows.length === 0) {
    writer.paragraph(section.empty ?? 'Nothing to show.', { color: MUTED });
    return;
  }
  header();
  for (const row of rows) {
    writer.ensure(LINE + 2, header);
    const style = row.style ?? 'normal';
    if (style === 'heading') {
      writer.page.drawRectangle({
        x: MARGIN,
        y: writer.y - LINE + 2,
        width: writer.width,
        height: LINE,
        color: SHADE,
      });
    }
    if (style === 'total') writer.rule(INK, 0.8);
    writer.y -= LINE - 2;
    let x = MARGIN;
    row.cells.forEach((cell, index) => {
      const column = section.columns[index];
      const width = widths[index] ?? 40;
      if (!column) return;
      const text = formatCell(column.kind, cell, currency);
      const indent = index === 0 && row.indent ? 10 : 0;
      const negative = text.startsWith('-') && column.kind !== 'text';
      writer.text(text, x + 3 + indent, {
        bold: style !== 'normal',
        width: width - 6 - indent,
        right: column.kind !== 'text',
        color: negative ? NEGATIVE : index === 0 && row.indent ? MUTED : INK,
      });
      x += width;
    });
    writer.y -= 2;
  }
}

export async function renderReportPdf(
  document: ReportDocument,
  { generatedAtText }: { generatedAtText: string },
): Promise<{ bytes: Uint8Array; rowsLeftOut: number }> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${document.title} — ${document.periodLabel}`);
  pdf.setAuthor(document.business.legalName ?? document.business.name);
  pdf.setCreator('Meroidea');
  pdf.setProducer('Meroidea');
  pdf.setCreationDate(new Date(document.generatedAt));

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fonts: Fonts = { regular, bold, supported: new Set(regular.getCharacterSet()) };
  const wide = document.sections.some((section) => section.columns.length > 5);
  const writer = new Writer(pdf, fonts, wide ? LANDSCAPE : PORTRAIT);

  // Heading: whose report, what, for when, by whom.
  const business = document.business.legalName ?? document.business.name;
  writer.y -= 12;
  writer.text(business, MARGIN, { size: 10, bold: true, color: MUTED });
  if (document.business.businessNumber) {
    writer.text(`ABN ${document.business.businessNumber}`, MARGIN, {
      size: 9,
      color: MUTED,
      width: writer.width,
      right: true,
    });
  }
  writer.y -= 22;
  writer.text(document.title, MARGIN, { size: 18, bold: true });
  writer.paragraph(document.periodLabel, { size: 10 });
  if (document.comparedWith) {
    writer.paragraph(`Compared with ${document.comparedWith.label}`, { size: 9, color: MUTED });
  }
  writer.paragraph(`Generated ${generatedAtText} by ${document.generatedBy}`, {
    size: 8,
    color: MUTED,
  });
  writer.y -= 6;
  writer.rule(INK, 1);

  for (const warning of document.warnings) {
    writer.y -= 4;
    writer.paragraph(`Note: ${warning}`, { bold: true });
  }

  if (document.metrics.length > 0) {
    const perRow = wide ? 4 : 3;
    const cell = writer.width / perRow;
    writer.y -= 6;
    for (let start = 0; start < document.metrics.length; start += perRow) {
      writer.ensure(34);
      writer.y -= 12;
      const group = document.metrics.slice(start, start + perRow);
      group.forEach((metric, index) => {
        writer.text(metric.label, MARGIN + index * cell, {
          size: 8,
          color: MUTED,
          width: cell - 8,
        });
      });
      writer.y -= 15;
      group.forEach((metric, index) => {
        writer.text(
          formatCell(metric.kind, metric.value, document.currency),
          MARGIN + index * cell,
          {
            size: 12,
            bold: true,
            width: cell - 8,
          },
        );
      });
      writer.y -= 4;
    }
  }

  let left = PDF_ROW_LIMIT;
  let rowsLeftOut = 0;
  for (const section of document.sections) {
    const rows = section.rows.slice(0, Math.max(0, left));
    rowsLeftOut += section.rows.length - rows.length;
    left -= rows.length;
    if (rows.length === 0 && section.rows.length > 0) continue;
    drawSection(writer, section, rows, document.currency);
  }

  writer.y -= 10;
  if (rowsLeftOut > 0) {
    writer.paragraph(
      `${rowsLeftOut.toLocaleString('en-AU')} rows are not in this PDF, which holds the first ${PDF_ROW_LIMIT.toLocaleString('en-AU')}. The CSV download holds every row.`,
      { bold: true },
    );
  }
  if (document.truncated) {
    writer.paragraph(
      'This report reached its size limit, so some rows were left out. Choose a shorter period to see every row.',
      { bold: true },
    );
  }
  for (const note of document.notes) {
    writer.y -= 2;
    writer.paragraph(note, { color: MUTED });
  }

  const total = writer.pages.length;
  writer.pages.forEach((page, index) => {
    const footer = safe(fonts, `${business} · ${document.title} · ${document.periodLabel}`);
    const width = writer.width - 80;
    page.drawText(fit(regular, footer, 7.5, width), {
      x: MARGIN,
      y: MARGIN - 6,
      size: 7.5,
      font: regular,
      color: MUTED,
    });
    const number = `Page ${index + 1} of ${total}`;
    page.drawText(number, {
      x: MARGIN + writer.width - regular.widthOfTextAtSize(number, 7.5),
      y: MARGIN - 6,
      size: 7.5,
      font: regular,
      color: MUTED,
    });
  });

  return { bytes: await pdf.save(), rowsLeftOut };
}
