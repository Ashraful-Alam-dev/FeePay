/**
 * Plain console.log tracing for the moving parts that are hard to see: Redis calls,
 * queue adds, workers, background jobs and cron. One line each, with a coloured tag:
 *
 *   16:02:11.204 [redis]  GET dashboard:all:2026-12 → MISS
 *   16:02:11.902 [queue]  add work/payroll.calculate jobId=payroll-… label="Dec 2026"
 *
 * On by default. TRACE_LOGS=false turns it off; it is always off under Jest.
 */
const COLORS: Record<string, number> = {
  redis: 31, // red
  queue: 35, // magenta
  worker: 36, // cyan
  job: 33, // yellow
  cron: 32, // green
  sse: 34, // blue
};

const enabled = () =>
  process.env.TRACE_LOGS !== 'false' && !process.env.JEST_WORKER_ID;

export function trace(
  area: keyof typeof COLORS | string,
  message: string,
): void {
  if (!enabled()) return;
  const d = new Date();
  const time = `${d.toLocaleTimeString('en-GB', { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  const tag = `[${area}]`.padEnd(9);
  const color = COLORS[area] ?? 37;
  console.log(`\x1b[90m${time}\x1b[0m \x1b[${color}m${tag}\x1b[0m ${message}`);
}

/** Short, single-line view of a payload for the log. */
export function brief(value: unknown, max = 120): string {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s && s.length > max ? `${s.slice(0, max)}…` : (s ?? '');
}
