import PDFDocument from 'pdfkit';

export interface TableSpec {
  title: string;
  subtitle: string;
  columns: {
    key: string;
    header: string;
    align?: 'left' | 'right';
    width?: number;
  }[];
  rows: Record<string, string | number>[];
  totals?: Record<string, string | number>;
}

/** RFC 4180 CSV with a BOM so Excel opens Bangla names and ৳ correctly. */
export function toCsv(t: TableSpec): Buffer {
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    t.columns.map((c) => cell(c.header)).join(','),
    ...t.rows.map((r) => t.columns.map((c) => cell(r[c.key])).join(',')),
    ...(t.totals
      ? [t.columns.map((c) => cell(t.totals![c.key] ?? '')).join(',')]
      : []),
  ];
  return Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
}

/** A plain A4 table: title, header row repeated on each page, totals, page numbers. */
export function toPdf(t: TableSpec): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: t.columns.length > 6 ? 'landscape' : 'portrait',
    margin: 40,
    bufferPages: true,
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const left = 40;
  const width = doc.page.width - 80;
  const shares = t.columns.map((c) => c.width ?? 1);
  const sum = shares.reduce((a, b) => a + b, 0);
  const widths = shares.map((s) => (s / sum) * width);
  const bottom = () => doc.page.height - 60;

  const line = (cells: (string | number)[], bold = false, shade = false) => {
    const h = 18;
    if (doc.y + h > bottom()) {
      doc.addPage();
      header();
    }
    const y = doc.y;
    if (shade)
      doc
        .rect(left, y - 3, width, h)
        .fillColor('#f3f4f6')
        .fill();
    let x = left;
    doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(9)
      .fillColor('#111827');
    cells.forEach((v, i) => {
      doc.text(String(v ?? ''), x + 3, y, {
        width: widths[i] - 6,
        align: t.columns[i].align ?? 'left',
        lineBreak: false,
        ellipsis: true,
      });
      x += widths[i];
    });
    doc.y = y + h;
  };
  const header = () =>
    line(
      t.columns.map((c) => c.header),
      true,
      true,
    );

  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor('#047857')
    .text(t.title, left, 40);
  doc.font('Helvetica').fontSize(10).fillColor('#6b7280').text(t.subtitle);
  doc.moveDown(1);
  header();
  t.rows.forEach((r) => line(t.columns.map((c) => r[c.key])));
  if (!t.rows.length) {
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#6b7280')
      .text('Nothing to show for this period.', left, doc.y + 6);
  }
  if (t.totals)
    line(
      t.columns.map((c) => t.totals![c.key] ?? ''),
      true,
      true,
    );

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#9ca3af')
      .text(
        `FeePay · page ${i + 1} of ${range.count}`,
        left,
        doc.page.height - 40,
        { width, align: 'center', lineBreak: false },
      );
  }
  doc.end();
  return done;
}
