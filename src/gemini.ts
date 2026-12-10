// Gemini usage, read and shown only. TeamAI does not relay Antigravity and
// holds no Google credential: the Antigravity terms forbid using its OAuth
// tokens inside third-party software and acting as a model proxy (README,
// "Scope and compliance"). What they do allow is calling the unmodified CLI as
// a tool, so the figures come from `agy usage --json`, which reads the quota of
// whichever single account agy is signed in to and spends none of it.
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { GeminiConfig, GeminiGroup, GeminiUsage, QuotaWindow } from './types.js';

export const DEFAULT_GEMINI_INTERVAL_MS = 10 * 60_000;
// Each read spawns a process; a mistyped interval (0, 10, a string) must not
// turn into one every millisecond, and reads must never overlap a slow one.
export const MIN_GEMINI_INTERVAL_MS = 60_000;
const READ_TIMEOUT_MS = 30_000;

export function geminiEnabled(config: GeminiConfig | undefined): boolean { return config?.enabled !== false; }
export function geminiIntervalMs(config: GeminiConfig | undefined): number {
  const value = config?.intervalMs;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(MIN_GEMINI_INTERVAL_MS, value) : DEFAULT_GEMINI_INTERVAL_MS;
}

// Whether there is anything to draw: a reading, or at least why there is none.
export function geminiHasNews(usage: GeminiUsage | null | undefined): usage is GeminiUsage {
  return Boolean(usage && (usage.groups.length || usage.error));
}
// Whether this reading failed where the previous one had not (or failed differently).
export function geminiNewlyFailed(next: GeminiUsage, previous: GeminiUsage | null | undefined): boolean {
  return next.error !== null && next.error !== previous?.error;
}
// A window as it stands now: past its reset it is back to full, whatever the
// last reading said. The dashboard and `teamai usage` both judge through this.
export function currentWindow(window: QuotaWindow, now = Date.now()): QuotaWindow {
  if (window.resetsAt == null || window.resetsAt > now) return window;
  return { usage: 0, resetsAt: null, ...(window.minutes !== undefined ? { minutes: window.minutes } : {}) };
}

// The window length agy names ('weekly', '5h'), in minutes; null when unknown.
function windowMinutes(window: unknown): number | null {
  if (window === 'weekly') return 10080;
  const match = typeof window === 'string' ? /^(\d+)(m|h|d)$/.exec(window) : null;
  if (!match) return null;
  return Number(match[1]) * (match[2] === 'm' ? 1 : match[2] === 'h' ? 60 : 1440);
}

// `agy usage --json` → groups of windows. Fields are picked one by one; the
// window's `usage` is the share spent, like every other gauge, so agy's
// remaining_fraction is turned around. A reset at the epoch means the window
// has never been used and has no reset scheduled.
export function parseAgyUsage(raw: string): GeminiGroup[] {
  const parsed = JSON.parse(raw) as { status?: unknown; command?: { data?: { groups?: unknown } } };
  // Only a short status code is kept: whatever else agy printed is not ours to echo.
  if (parsed.status !== undefined && parsed.status !== 'SUCCESS') throw new Error(`agy usage: ${typeof parsed.status === 'string' && /^[A-Z_]{1,32}$/.test(parsed.status) ? parsed.status : 'bad status'}`);
  const groups = parsed.command?.data?.groups;
  if (!Array.isArray(groups)) throw new Error('agy usage: no groups in the output');
  return groups.map((group: { name?: unknown; buckets?: unknown }) => {
    const windows: Record<string, QuotaWindow> = {};
    for (const bucket of Array.isArray(group.buckets) ? group.buckets as Array<Record<string, unknown>> : []) {
      const key = typeof bucket.window === 'string' ? bucket.window : typeof bucket.id === 'string' ? bucket.id : null;
      if (!key) continue;
      const remaining = typeof bucket.remaining_fraction === 'number' && Number.isFinite(bucket.remaining_fraction) ? Math.max(0, Math.min(1, bucket.remaining_fraction)) : null;
      const reset = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
      windows[key] = { usage: remaining === null ? null : 1 - remaining, resetsAt: Number.isFinite(reset) && reset > 0 ? reset : null, minutes: windowMinutes(bucket.window) };
    }
    return { name: typeof group.name === 'string' ? group.name : 'Gemini', windows };
  });
}

// What the server keeps of a reading: everything but the `missing` signal,
// including checkedAt, which `R` follows to know this read has finished.
export function geminiReadingState(reading: GeminiUsage & { missing?: boolean }): GeminiUsage {
  return { groups: reading.groups, measuredAt: reading.measuredAt, error: reading.error, checkedAt: reading.checkedAt };
}

export type AgyRunner = (command: string, args: string[]) => Promise<string>;
const runAgy: AgyRunner = (command, args) => new Promise((resolve, reject) => {
  // Run from the home directory so agy never treats the relay's cwd as a workspace.
  execFile(command, args, { cwd: homedir(), timeout: READ_TIMEOUT_MS, maxBuffer: 1 << 20 }, (error, stdout) => {
    if (error) { reject(error); return; }
    resolve(stdout);
  });
});

// One reading. Never throws: a failure keeps the last figures and says why,
// the way a failed usage read does for the relayed accounts. `missing` is set
// when agy is not installed, so the caller can stop asking.
// agy's installer puts it in ~/.local/bin, which a server started by launchd
// or another supervisor usually lacks on its PATH. With no command configured,
// that location is tried when a bare `agy` is not found.
export function agyCandidates(config: GeminiConfig | undefined, home = homedir()): string[] {
  return config?.command ? [config.command] : ['agy', join(home, '.local', 'bin', 'agy')];
}

async function runFirstFound(candidates: string[], run: AgyRunner): Promise<string> {
  for (const [index, command] of candidates.entries()) {
    try { return await run(command, ['usage', '--json']); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || index === candidates.length - 1) throw error;
    }
  }
  throw new Error('agy usage: no command');
}

export async function readGeminiUsage(previous: GeminiUsage | null | undefined, config: GeminiConfig | undefined, run: AgyRunner = runAgy, now = Date.now()): Promise<GeminiUsage & { missing?: boolean }> {
  try {
    const groups = parseAgyUsage(await runFirstFound(agyCandidates(config), run));
    return { groups, measuredAt: now, error: null, checkedAt: Math.max(now, Date.now()) };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { killed?: boolean };
    const missing = err.code === 'ENOENT';
    // A short reason only — never the command's output, which is not ours to echo.
    const reason = missing ? 'agy not found' : err.killed ? 'timeout' : typeof err.code === 'number' ? `exit ${err.code}` : err instanceof SyntaxError ? 'unreadable output' : err.message.startsWith('agy usage:') ? err.message.slice(11) : 'read failed';
    return { groups: previous?.groups ?? [], measuredAt: previous?.measuredAt ?? null, error: reason, checkedAt: Math.max(now, Date.now()), ...(missing ? { missing } : {}) };
  }
}
