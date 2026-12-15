import PDFDocument from 'pdfkit';
import type { StatementData } from './statement.service';

/**
 * The summary report as a classic, print-friendly A4 PDF: Times type, black ink with
 * grey rules, a title block, numbered sections and ruled tables with right-aligned
 * figures. Amounts are in BDT with two decimals; the built-in fonts have no taka sign.
 */

const PAGE = { margin: 56, footer: 36 };
const INK = '#111111';
const MUTED = '#555555';
const RULE = '#888888';
const SHADE = '#f2f2f2';

const FEE_TYPES: Record<string, string> = {
  tuition: 'Tuition',
  admission: 'Admission',
  exam: 'Exam',
  transport: 'Transport',
  other: 'Other',
};
const METHODS: Record<string, string> = {
  cash: 'Cash',
  bkash: 'bKash',
  nagad: 'Nagad',
  bank: 'Bank transfer',
};
const STATUSES: Record<string, string> = {
  paid: 'Paid',
  partial: 'Partly paid',
  unpaid: 'Unpaid (not yet due)',
  overdue: 'Overdue',
};

type Align = 'left' | 'right';
interface Column {
  header: string;
  width: number; // share of the text width; shares are scaled to fit
  align?: Align;
}

export function renderStatementPdf(data: StatementData): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: {
      top: PAGE.margin,
      bottom: PAGE.margin,
      left: PAGE.margin,
      right: PAGE.margin,
    },
    bufferPages: true, // footers ("Page 1 of 3") are written once the page count is known
    info: {
      Title: `Fee Collection Summary Report, ${longDate(data.from)} to ${longDate(data.to)}`,
      Author: 'FeePay',
      Subject: 'Fee collection summary',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = PAGE.margin;
  const width = doc.page.width - PAGE.margin * 2;
  const bottom = () => doc.page.height - PAGE.margin - PAGE.footer;

  const rule = (y: number, weight = 0.5, color = RULE) =>
    doc
      .moveTo(left, y)
      .lineTo(left + width, y)
      .lineWidth(weight)
      .strokeColor(color)
      .stroke();

  const ensure = (height: number) => {
    if (doc.y + height > bottom()) {
      doc.addPage();
      doc.y = PAGE.margin;
    }
  };

  // ---- Title block -------------------------------------------------------------
  doc
    .font('Times-Bold')
    .fontSize(11)
    .fillColor(MUTED)
    .text('F E E P A Y', left, PAGE.margin, {
      width,
      align: 'center',
      characterSpacing: 1,
    });
  doc
    .font('Times-Roman')
    .fontSize(9)
    .text('Fee Management', { width, align: 'center' });
  doc.moveDown(0.8);
  doc
    .font('Times-Bold')
    .fontSize(20)
    .fillColor(INK)
    .text('Fee Collection Summary Report', { width, align: 'center' });
  doc.moveDown(0.3);
  doc
    .font('Times-Italic')
    .fontSize(11.5)
    .text(`Reporting period: ${longDate(data.from)} to ${longDate(data.to)}`, {
      width,
      align: 'center',
    });
  doc.moveDown(0.8);
  const y0 = doc.y;
  rule(y0, 1.2, INK);
  rule(y0 + 2.5, 0.4, INK);
  doc.y = y0 + 9;
  doc.font('Times-Roman').fontSize(9.5).fillColor(MUTED);
  const metaY = doc.y;
  doc.text('Prepared for: Administrator', left, metaY, {
    width: width / 2,
  });
  doc.text(
    `Generated: ${dhakaDateTime(data.generatedAt)} (Asia/Dhaka)`,
    left + width / 2,
    metaY,
    {
      width: width / 2,
      align: 'right',
    },
  );
  doc.x = left;
  doc.moveDown(1.6);

  // ---- Helpers -------------------------------------------------------------------
  let section = 0;
  const heading = (title: string, note?: string) => {
    ensure(70);
    section += 1;
    doc
      .font('Times-Bold')
      .fontSize(13)
      .fillColor(INK)
      .text(`${section}.  ${title}`, left, doc.y, { width });
    const y = doc.y + 2;
    rule(y, 0.6, INK);
    doc.y = y + 6;
    if (note) {
      doc
        .font('Times-Italic')
        .fontSize(9.5)
        .fillColor(MUTED)
        .text(note, left, doc.y, { width });
      doc.moveDown(0.5);
    }
  };

  const table = (
    columns: Column[],
    rows: string[][],
    opts: { total?: string[]; empty?: string } = {},
  ) => {
    const scale = width / columns.reduce((t, c) => t + c.width, 0);
    const widths = columns.map((c) => c.width * scale);
    const pad = 5;
    const rowH = 17;

    const drawRow = (cells: string[], font: string, y: number) => {
      let x = left;
      doc.font(font).fontSize(10).fillColor(INK);
      cells.forEach((cell, i) => {
        doc.text(cell, x + pad, y + 4.5, {
          width: widths[i] - pad * 2,
          align: columns[i].align ?? 'left',
          lineBreak: false,
          ellipsis: true,
        });
        x += widths[i];
      });
    };
    const drawHeader = () => {
      const y = doc.y;
      rule(y, 0.9, INK);
      drawRow(
        columns.map((c) => c.header),
        'Times-Bold',
        y,
      );
      rule(y + rowH, 0.5, INK);
      doc.y = y + rowH;
    };

    ensure(rowH * 3);
    drawHeader();
    if (rows.length === 0) {
      doc
        .font('Times-Italic')
        .fontSize(10)
        .fillColor(MUTED)
        .text(
          opts.empty ?? 'No records in this period.',
          left + pad,
          doc.y + 4.5,
          {
            width: width - pad * 2,
          },
        );
      doc.y = doc.y + 4;
      rule(doc.y, 0.9, INK);
    }
    rows.forEach((cells, r) => {
      if (doc.y + rowH > bottom()) {
        doc.addPage();
        doc.y = PAGE.margin;
        drawHeader();
      }
      const y = doc.y;
      if (r % 2 === 1) doc.rect(left, y, width, rowH).fill(SHADE);
      drawRow(cells, 'Times-Roman', y);
      doc.y = y + rowH;
    });
    if (rows.length > 0) {
      if (opts.total) {
        ensure(rowH + 4);
        const y = doc.y;
        rule(y, 0.5, INK);
        drawRow(opts.total, 'Times-Bold', y);
        doc.y = y + rowH;
      }
      rule(doc.y, 0.9, INK);
    }
    doc.x = left;
    doc.y += 18;
  };

  // ---- 1. Summary ----------------------------------------------------------------
  const s = data.summary;
  heading(
    'Summary',
    'Billing figures cover invoices due in the reporting period. Net cash received covers payments recorded in the period, on any invoice, less refunds issued in the period. Voided payments are excluded.',
  );
  const facts: [string, string][] = [
    ['Active students (today)', count(s.activeStudents)],
    ['Invoices due in the period', count(s.invoices)],
    ['Amount billed (incl. late fees)', `${money(s.billed)} BDT`],
    ['Paid against these invoices', `${money(s.paidOnBilled)} BDT`],
    ['Collection rate', pct(s.rate)],
    ['Still outstanding on these invoices', `${money(s.outstanding)} BDT`],
    ['Overdue invoices (today)', count(s.overdueInvoices)],
    ['Late fees charged in the period', `${money(s.lateFees)} BDT`],
    ['Payments recorded in the period', count(s.payments)],
    [
      'Refunds issued in the period',
      `${money(s.refunded)} BDT (${count(s.refunds)})`,
    ],
    ['Net cash received in the period', `${money(s.cashReceived)} BDT`],
  ];
  ensure(facts.length * 17 + 10);
  rule(doc.y, 0.9, INK);
  facts.forEach(([label, value], i) => {
    const y = doc.y;
    if (i % 2 === 1) doc.rect(left, y, width, 17).fill(SHADE);
    doc.font('Times-Roman').fontSize(10.5).fillColor(INK);
    doc.text(label, left + 5, y + 4, { width: width * 0.62, lineBreak: false });
    doc.font('Times-Bold').text(value, left + width * 0.6, y + 4, {
      width: width * 0.4 - 5,
      align: 'right',
      lineBreak: false,
    });
    doc.y = y + 17;
  });
  rule(doc.y, 0.9, INK);
  doc.x = left;
  doc.y += 18;

  // ---- 2. Monthly breakdown -------------------------------------------------------
  heading(
    'Monthly breakdown',
    'Amounts in BDT. Months are calendar months in Asia/Dhaka time, limited to the reporting period.',
  );
  table(
    [
      { header: 'Month', width: 2.2 },
      { header: 'Billed', width: 2, align: 'right' },
      { header: 'Paid on billed', width: 2, align: 'right' },
      { header: 'Rate', width: 1.1, align: 'right' },
      { header: 'Cash received', width: 2, align: 'right' },
    ],
    data.months.map((m) => [
      monthName(m.month),
      money(m.billed),
      money(m.paidOnBilled),
      pct(m.rate),
      money(m.cashReceived),
    ]),
    {
      total: [
        'Total',
        money(s.billed),
        money(s.paidOnBilled),
        pct(s.rate),
        money(s.cashReceived),
      ],
    },
  );

  // ---- 3. By batch ----------------------------------------------------------------
  heading(
    'Collection by batch',
    'Amounts in BDT, for invoices due in the period. Outstanding and overdue are as of today.',
  );
  table(
    [
      { header: 'Batch', width: 1.1 },
      { header: 'Students', width: 1.3, align: 'right' },
      { header: 'Billed', width: 2, align: 'right' },
      { header: 'Paid', width: 2, align: 'right' },
      { header: 'Rate', width: 1.1, align: 'right' },
      { header: 'Outstanding', width: 2, align: 'right' },
      { header: 'Overdue', width: 1.2, align: 'right' },
    ],
    data.batches.map((b) => [
      b.batch,
      count(b.activeStudents),
      money(b.billed),
      money(b.paidOnBilled),
      pct(b.rate),
      money(b.outstanding),
      count(b.overdueInvoices),
    ]),
    {
      total: [
        'All',
        count(s.activeStudents),
        money(s.billed),
        money(s.paidOnBilled),
        pct(s.rate),
        money(s.outstanding),
        count(s.overdueInvoices),
      ],
      empty: 'No batches yet.',
    },
  );

  // ---- 4. Payment methods ---------------------------------------------------------
  heading(
    'Payments by method',
    'Payments recorded in the period, net of refunds by refund method. Amounts in BDT.',
  );
  table(
    [
      { header: 'Method', width: 3 },
      { header: 'Payments', width: 1.5, align: 'right' },
      { header: 'Amount', width: 2.2, align: 'right' },
      { header: 'Share', width: 1.3, align: 'right' },
    ],
    data.methods.map((m) => [
      METHODS[m.method] ?? m.method,
      count(m.payments),
      money(m.amount),
      pct(share(m.amount, s.cashReceived)),
    ]),
    {
      total: [
        'Total',
        count(s.payments),
        money(s.cashReceived),
        s.payments ? '100.0%' : '–',
      ],
      empty: 'No payments were recorded in this period.',
    },
  );

  // ---- 5. Invoice status ----------------------------------------------------------
  heading(
    'Invoice status',
    'Invoices due in the period, by their status today. Amounts billed, in BDT.',
  );
  table(
    [
      { header: 'Status', width: 3.5 },
      { header: 'Invoices', width: 1.5, align: 'right' },
      { header: 'Amount billed', width: 2.2, align: 'right' },
      { header: 'Share', width: 1.3, align: 'right' },
    ],
    data.statuses.map((st) => [
      STATUSES[st.status] ?? st.status,
      count(st.invoices),
      money(st.amount),
      pct(share(String(st.invoices), String(s.invoices))),
    ]),
    {
      total: [
        'Total',
        count(s.invoices),
        money(s.billed),
        s.invoices ? '100.0%' : '–',
      ],
      empty: 'No invoices were due in this period.',
    },
  );

  // ---- 6. Fee types ---------------------------------------------------------------
  heading('Fees by type', 'Invoices due in the period. Amounts in BDT.');
  table(
    [
      { header: 'Fee type', width: 2.2 },
      { header: 'Invoices', width: 1.3, align: 'right' },
      { header: 'Billed', width: 2, align: 'right' },
      { header: 'Paid', width: 2, align: 'right' },
      { header: 'Outstanding', width: 2, align: 'right' },
    ],
    data.feeTypes.map((f) => [
      FEE_TYPES[f.feeType] ?? f.feeType,
      count(f.invoices),
      money(f.billed),
      money(f.paid),
      money(f.outstanding),
    ]),
    {
      total: [
        'Total',
        count(s.invoices),
        money(s.billed),
        money(s.paidOnBilled),
        money(s.outstanding),
      ],
      empty: 'No invoices were due in this period.',
    },
  );

  // ---- Notes ------------------------------------------------------------------------
  ensure(80);
  doc
    .font('Times-Bold')
    .fontSize(10)
    .fillColor(INK)
    .text('Notes', left, doc.y, { width });
  doc.moveDown(0.2);
  doc.font('Times-Roman').fontSize(9).fillColor(MUTED);
  [
    'Collection rate is the amount paid against invoices due in the period, divided by the amount billed for them.',
    'Cash received can differ from amounts paid on billed invoices, because a payment in the period may settle an invoice due earlier or later.',
    'Figures are taken from the FeePay ledger at the time of generation. Reminders are sent as text messages and are not included.',
  ].forEach((n) =>
    doc.text(`•  ${n}`, left, doc.y, { width, paragraphGap: 2 }),
  );

  // ---- Footer on every page -------------------------------------------------------
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const fy = doc.page.height - PAGE.margin - 10;
    // Draw below the bottom margin without pdfkit opening a new page.
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    rule(fy - 6, 0.4, RULE);
    doc.font('Times-Roman').fontSize(8.5).fillColor(MUTED);
    doc.text(
      'FeePay · Fee Collection Summary Report · Confidential',
      left,
      fy,
      {
        width: width * 0.7,
        lineBreak: false,
      },
    );
    doc.text(
      `Page ${i - range.start + 1} of ${range.count}`,
      left + width * 0.7,
      fy,
      {
        width: width * 0.3,
        align: 'right',
        lineBreak: false,
      },
    );
    doc.page.margins.bottom = savedBottom;
  }

  doc.end();
  return done;
}

// ---- Formatting -------------------------------------------------------------------

/** "12345.5" → "12,345.50" (string maths, never floats). */
function money(amount: string): string {
  const negative = amount.startsWith('-');
  const [int, frac = ''] = amount.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${(frac + '00').slice(0, 2)}`;
}

function count(n: number): string {
  return n.toLocaleString('en-US');
}

function pct(rate: string | null): string {
  return rate === null ? '–' : `${rate}%`;
}

/** part / whole as "40.0", using paisa (or plain counts) so it is exact. */
function share(part: string, whole: string): string | null {
  const p = toUnits(part);
  const w = toUnits(whole);
  if (w === 0n) return null;
  const tenths = (p * 1000n + w / 2n) / w;
  return `${tenths / 10n}.${tenths % 10n}`;
}

function toUnits(v: string): bigint {
  const [int, frac = ''] = v.split('.');
  return BigInt(int) * 100n + BigInt((frac + '00').slice(0, 2));
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2026-11-01" → "November 2026" */
function monthName(date: string): string {
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
}

/** "2026-11-05" → "5 November 2026" */
function longDate(date: string): string {
  return `${Number(date.slice(8, 10))} ${monthName(date)}`;
}

const dhakaFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function dhakaDateTime(iso: string): string {
  return dhakaFmt.format(new Date(iso)).replace(' at ', ', ');
}
