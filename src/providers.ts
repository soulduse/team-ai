import type { OAuthCredential, Provider, ProviderId, QuotaSnapshot, QuotaWindow, ResetCredits } from './types.js';

// accept-encoding is dropped too: fetch negotiates and decompresses on its own,
// and echoing the client's preference upstream only invites a compressed body we
// would then forward with a mismatched encoding header.
const HOP_HEADERS = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authorization', 'proxy-authenticate', 'cookie', 'x-api-key', 'accept-encoding']);

function outboundHeaders(incoming: Headers): Headers {
  const headers = new Headers(incoming);
  for (const key of HOP_HEADERS) headers.delete(key);
  headers.delete('authorization');
  return headers;
}

function retryAfter(headers: Headers, fallback = 60_000): number {
  const raw = headers.get('retry-after');
  if (!raw) return fallback;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.min(7 * 86_400_000, Math.max(1_000, seconds * 1_000));
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.min(7 * 86_400_000, Math.max(1_000, date - Date.now())) : fallback;
}

// How long until the Codex window that just rejected the request actually
// rolls over. Codex omits retry-after on a usage-limit 429 but always states
// the reset on the window headers, with `resets_in_seconds`/`resets_at` in the
// body as a second source. Prefer the window that is actually spent (100%);
// clamp to the same bounds as retryAfter so a bad value cannot park an account
// for longer than a week or un-bench it instantly.
function codexResetMs(headers: Headers, body: string, fallback = 60_000): number {
  const clamp = (ms: number): number => Math.min(7 * 86_400_000, Math.max(1_000, ms));
  const spent: number[] = [];
  const any: number[] = [];
  for (const window of ['primary', 'secondary']) {
    const after = Number(headers.get(`x-codex-${window}-reset-after-seconds`));
    if (!Number.isFinite(after) || after <= 0) continue;
    const used = Number(headers.get(`x-codex-${window}-used-percent`));
    (Number.isFinite(used) && used >= 100 ? spent : any).push(after * 1000);
  }
  const fromHeaders = spent.length ? Math.min(...spent) : null;
  if (fromHeaders !== null) return clamp(fromHeaders);
  try {
    const parsed = JSON.parse(body) as { error?: { resets_in_seconds?: unknown; resets_at?: unknown } };
    const seconds = parsed.error?.resets_in_seconds;
    if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) return clamp(seconds * 1000);
    const at = parsed.error?.resets_at;
    if (typeof at === 'number' && Number.isFinite(at) && at > 0) {
      const ms = (at < 10_000_000_000 ? at * 1000 : at) - Date.now();
      if (ms > 0) return clamp(ms);
    }
  } catch { /* not the JSON error shape */ }
  return any.length ? clamp(Math.min(...any)) : fallback;
}

// The identity Claude Code tucks into metadata.user_id: a JSON string carrying
// device_id, account_uuid and session_id. Null when the body is not that shape.
function claudeIdentity(body: Buffer): Record<string, unknown> | null {
  if (body.length === 0) return null;
  try {
    const parsed = JSON.parse(body.toString('utf8')) as { metadata?: { user_id?: unknown } };
    if (typeof parsed.metadata?.user_id !== 'string') return null;
    const identity = JSON.parse(parsed.metadata.user_id) as unknown;
    return identity && typeof identity === 'object' ? identity as Record<string, unknown> : null;
  } catch { return null; }
}

// A session key as the client named it, or null. Bounded so a runaway header
// cannot bloat the affinity map: real ids are UUIDs.
function sessionId(value: unknown): string | null { return typeof value === 'string' && value.length > 0 ? value.slice(0, 200) : null; }

async function tokenRefresh(url: string, contentType: string, body: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': contentType, accept: 'application/json' }, body, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw Object.assign(new Error(`OAuth refresh failed (${response.status})`), { status: response.status });
  return await response.json() as Record<string, unknown>;
}

function expiry(data: Record<string, unknown>): number {
  if (typeof data.expires_at === 'number') return data.expires_at < 10_000_000_000 ? data.expires_at * 1000 : data.expires_at;
  return Date.now() + (typeof data.expires_in === 'number' ? data.expires_in : 3600) * 1000;
}

function timestamp(raw: string | null): number | null {
  if (!raw) return null;
  const numeric = Number(raw);
  if (/^\d+(?:\.\d+)?$/.test(raw) && Number.isFinite(numeric)) return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

// Claude's /api/oauth/usage, reduced to the windows the proxy already names
// from response headers: `limits` carries the session, the weekly total and
// the model-scoped weekly (Fable) bucket, each with its own reset. The legacy
// five_hour/seven_day fields back it up for a response without `limits`.
interface ClaudeUsageLimit { kind?: string; percent?: number; resets_at?: string | null; scope?: { model?: { display_name?: string | null } | null } | null }
interface ClaudeUsageWindow { utilization?: number | null; resets_at?: string | null }
const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
// Used for the ticket read until the relay has seen a live Claude Code request.
const TICKETS_USER_AGENT = 'claude-cli/2.1.322 (external, cli)';
// After upstream refuses the ticket form for an account, plain reads only for this long.
// Per account: one account's refusal (an ineligible seat, say) says nothing about the rest.
const TICKETS_RETRY_MS = 6 * 3_600_000;
const ticketsRefusedUntil = new Map<string, number>();

// Anthropic's answer, on every OAuth endpoint, while it refuses OAuth for an
// organization — seen while a subscription was past due (2026-11-22). It names
// the account, not the request, so it is not a 403 to doubt.
const OAUTH_BLOCKED = 'oauth_not_allowed_for_organization';
export function claudeOAuthBlocked(body: string): boolean { return body.includes(OAUTH_BLOCKED); }

// A failed usage read, carrying its HTTP status and whether the organization is
// refusing OAuth, so the pool can show why and bench a blocked account.
export class UsageReadError extends Error {
  constructor(readonly status: number, readonly blocked: boolean, detail = String(status)) { super(`Claude usage failed (${detail})${blocked ? ` ${OAUTH_BLOCKED}` : ''}`); }
}
async function usageReadError(response: Response, detail?: string): Promise<UsageReadError> {
  const body = await response.text().catch(() => '');
  return new UsageReadError(response.status, claudeOAuthBlocked(body), detail);
}

// `cedar_ember` (asked for with ?cedar_ember=1) lists the limit-reset tickets. A
// ticket whose `clears` names `seven_day` resets the whole weekly limit; one
// that does not clears only the model-scoped (Fable) window. Paused or used-up
// grants are not counted.
export function claudeResetCredits(data: unknown): ResetCredits | null {
  const ember = (data as { cedar_ember?: { eligible?: unknown; grants?: unknown } } | null)?.cedar_ember;
  if (!ember || typeof ember !== 'object') return null;
  const now = Date.now();
  const credits: ResetCredits = { general: 0, fable: 0, nextExpiry: null, readAt: now };
  // an account that lost eligibility (or has no grants) shows none, not a stale count
  if (ember.eligible === false || !Array.isArray(ember.grants)) return credits;
  for (const raw of ember.grants as Array<Record<string, unknown> | null>) {
    if (!raw || raw.paused === true) continue;
    const left = typeof raw.resets_left === 'number' && Number.isInteger(raw.resets_left) ? raw.resets_left : 1;
    if (left <= 0) continue;
    const ends = timestamp(typeof raw.ends_at === 'string' ? raw.ends_at : null);
    if (ends !== null && ends <= now) continue;
    const clears = Array.isArray(raw.clears) ? raw.clears : [];
    if (clears.includes('seven_day')) credits.general += left;
    else if (clears.includes('seven_day_overage_included')) credits.fable += left;
    else continue; // a ticket for a window TeamAI does not show
    if (ends !== null && (credits.nextExpiry === null || ends < credits.nextExpiry)) credits.nextExpiry = ends;
  }
  return credits;
}

export function claudeUsageQuota(data: { limits?: ClaudeUsageLimit[] | null; five_hour?: ClaudeUsageWindow | null; seven_day?: ClaudeUsageWindow | null; cedar_ember?: unknown }): QuotaSnapshot | null {
  const windows: Record<string, QuotaWindow> = {};
  const put = (name: string, percent: number | null | undefined, reset: string | null | undefined): void => {
    if (typeof percent === 'number' && Number.isFinite(percent)) windows[name] = { usage: Math.max(0, Math.min(1, percent / 100)), resetsAt: timestamp(reset ?? null) };
  };
  for (const limit of data.limits ?? []) {
    if (limit.kind === 'session') put('5h', limit.percent, limit.resets_at);
    else if (limit.kind === 'weekly_all') put('7d', limit.percent, limit.resets_at);
    else if (limit.kind === 'weekly_scoped' && /fable/i.test(limit.scope?.model?.display_name ?? '')) put('7d_oi', limit.percent, limit.resets_at);
  }
  if (!windows['5h']) put('5h', data.five_hour?.utilization, data.five_hour?.resets_at);
  if (!windows['7d']) put('7d', data.seven_day?.utilization, data.seven_day?.resets_at);
  if (!Object.keys(windows).length) return null;
  const routing = ['5h', '7d'].map((name) => windows[name]).filter((x) => x?.usage != null).sort((a, b) => (b?.usage ?? 0) - (a?.usage ?? 0))[0];
  const resetCredits = claudeResetCredits(data);
  return { routingUsage: routing?.usage ?? null, routingResetsAt: routing?.resetsAt ?? null, windows, ...(resetCredits ? { resetCredits } : {}) };
}

// Codex's /wham/usage: the same primary/secondary windows the x-codex-* headers
// carry, with the window length in seconds rather than minutes.
interface CodexUsageWindow { used_percent?: number | null; limit_window_seconds?: number | null; reset_after_seconds?: number | null; reset_at?: number | null }
export function codexUsageQuota(data: { rate_limit?: { primary_window?: CodexUsageWindow | null; secondary_window?: CodexUsageWindow | null } | null }): QuotaSnapshot | null {
  const windows: Record<string, QuotaWindow> = {};
  for (const [name, window] of [['primary', data.rate_limit?.primary_window], ['secondary', data.rate_limit?.secondary_window]] as const) {
    if (!window || typeof window.used_percent !== 'number' || !Number.isFinite(window.used_percent)) continue;
    const reset = typeof window.reset_at === 'number' && window.reset_at > 0 ? (window.reset_at < 10_000_000_000 ? window.reset_at * 1000 : window.reset_at)
      : typeof window.reset_after_seconds === 'number' && window.reset_after_seconds > 0 ? Date.now() + window.reset_after_seconds * 1000 : null;
    const minutes = typeof window.limit_window_seconds === 'number' && window.limit_window_seconds > 0 ? Math.round(window.limit_window_seconds / 60) : null;
    windows[name] = { usage: Math.max(0, Math.min(1, window.used_percent / 100)), resetsAt: reset, minutes };
  }
  const binding = Object.values(windows).sort((a, b) => (b.usage ?? 0) - (a.usage ?? 0))[0];
  return binding ? { routingUsage: binding.usage, routingResetsAt: binding.resetsAt, windows } : null;
}

export const claudeProvider: Provider = {
  id: 'claude', label: 'Claude', upstreamBase: 'https://api.anthropic.com', fableModel: 'claude-fable-5-1',
  normalizePath(path) { return path.startsWith('/v1/') || path.startsWith('/api/') ? path : null; },
  buildHeaders(incoming, account) {
    const headers = outboundHeaders(incoming);
    headers.set('authorization', `Bearer ${account.credential.accessToken}`);
    headers.delete('x-api-key');
    return headers;
  },
  rewriteBody(body, account) {
    if (!account.credential.accountId || body.length === 0) return body;
    try {
      const parsed = JSON.parse(body.toString('utf8')) as { metadata?: { user_id?: string } };
      if (parsed.metadata?.user_id) {
        try {
          const identity = JSON.parse(parsed.metadata.user_id) as Record<string, unknown>;
          if (typeof identity.account_uuid === 'string') {
            identity.account_uuid = account.credential.accountId;
            parsed.metadata.user_id = JSON.stringify(identity);
            return Buffer.from(JSON.stringify(parsed));
          }
        } catch { /* unknown user_id shape */ }
      }
    } catch { /* non-JSON passthrough */ }
    return body;
  },
  readQuota(headers) {
    const windows: Record<string, { usage: number | null; resetsAt: number | null }> = {};
    const names = new Set<string>();
    for (const [key] of headers) { const match = /^anthropic-ratelimit-unified-(5h|7d(?:_[a-z0-9]+)?)-(?:utilization|reset)$/i.exec(key); if (match?.[1]) names.add(match[1]); }
    for (const name of names) {
      // Number(null) is 0, so an absent utilization header would otherwise
      // read as a measured empty window rather than as no measurement.
      const raw = headers.get(`anthropic-ratelimit-unified-${name}-utilization`);
      const usage = raw === null || raw.trim() === '' ? NaN : Number(raw);
      const reset = timestamp(headers.get(`anthropic-ratelimit-unified-${name}-reset`));
      if (!Number.isFinite(usage) && reset === null) continue;
      windows[name] = { usage: Number.isFinite(usage) ? usage : null, resetsAt: reset };
    }
    const routing = ['5h', '7d'].map((name) => windows[name]).filter((x) => x?.usage !== null && x?.usage !== undefined).sort((a, b) => (b?.usage ?? 0) - (a?.usage ?? 0))[0];
    return Object.keys(windows).length ? { routingUsage: routing?.usage ?? null, routingResetsAt: routing?.resetsAt ?? null, windows } : null;
  },
  classifyFailure(status, headers, body) {
    if (status === 401) return { kind: 'auth', retryAfterMs: 0 };
    if (status === 403 && claudeOAuthBlocked(body)) return { kind: 'blocked', retryAfterMs: 0 };
    if (status === 403) return { kind: 'forbidden', retryAfterMs: 30 * 60_000 };
    if (status === 429) {
      // A rejected status can appear on a named window (5h, 7d, 7d_oi, …) OR on
      // the top-level `unified-status`, which has no window suffix. A real Fable
      // 429 carries BOTH the top-level rejected AND `7d_oi-status: rejected`
      // while the shared 5h/7d windows stay `allowed`. So the top-level bit
      // alone cannot say whether the whole account is spent — only the shared
      // windows can. Judge on those: if the response names a shared window and
      // none of them is rejected, the rejection is the Fable family's and the
      // account still serves every other model.
      const statusOf = (name: string): string | null => headers.get(`anthropic-ratelimit-unified-${name}-status`);
      const anyRejected = [...headers].some(([key, value]) => key.startsWith('anthropic-ratelimit-unified-') && key.endsWith('-status') && value === 'rejected');
      if (!anyRejected) return { kind: 'transient', retryAfterMs: retryAfter(headers) };
      const s5h = statusOf('5h'); const s7d = statusOf('7d');
      const fableRejected = [...headers].some(([key, value]) => /^anthropic-ratelimit-unified-7d_[a-z0-9]+-status$/i.test(key) && value === 'rejected');
      // A shared window explicitly said rejected → the account itself is spent.
      if (s5h === 'rejected' || s7d === 'rejected') return { kind: 'quota', retryAfterMs: retryAfter(headers) };
      // The Fable window is rejected and the shared windows (if reported) are
      // not → bench the Fable window only, keep the account for other models.
      if (fableRejected && (s5h !== null || s7d !== null)) return { kind: 'model-quota', retryAfterMs: retryAfter(headers) };
      // Only the top-level bit is rejected with no shared window to vouch for the
      // account: fall back to the safe reading and bench the whole account.
      return { kind: 'quota', retryAfterMs: retryAfter(headers) };
    }
    if (status >= 500) return { kind: 'transient', retryAfterMs: retryAfter(headers, 1_000) };
    return { kind: 'fatal', retryAfterMs: 0 };
  },
  async refresh(credential) {
    if (!credential.refreshToken) throw new Error('No Claude refresh token');
    const data = await tokenRefresh('https://platform.claude.com/v1/oauth/token', 'application/json', JSON.stringify({ grant_type: 'refresh_token', refresh_token: credential.refreshToken, client_id: '9d1c250a-e61b-44d9-88ed-5944d1962f5e' }));
    return { ...credential, accessToken: String(data.access_token), refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : credential.refreshToken, expiresAt: expiry(data) };
  },
  // Only the top model draws on the model-weekly window, so only those requests
  // should be ranked by it. Anything else — Opus, Sonnet, Haiku — is routed to
  // accounts whose Fable budget is already gone, leaving the remaining Fable
  // headroom for the requests that cannot be served any other way.
  //
  // An unreadable or model-less body counts as Fable: the conservative reading
  // keeps an unknown request on the existing behaviour rather than silently
  // spending an account that was being reserved.
  usesFableBudget(path, body) {
    // Claude Code calls /v1/messages?beta=true; the query must not turn every
    // request into a Fable one, or the model split never applies to real traffic.
    if (!new URL(path, 'http://localhost').pathname.endsWith('/messages') || body.length === 0) return true;
    try {
      const parsed = JSON.parse(body.toString('utf8')) as { model?: unknown };
      if (typeof parsed.model !== 'string') return true;
      return /fable/i.test(parsed.model);
    } catch { return true; }
  },
  // One Claude Code session names itself twice: a header on every request and
  // the same id inside metadata.user_id. The header is read first so a
  // multi-megabyte body is only parsed when a client sends no header.
  sessionKey(headers, body) {
    return sessionId(headers.get('x-claude-code-session-id')) ?? sessionId(claudeIdentity(body)?.session_id);
  },
  defaultProbe() {
    // The shape Claude Code itself sends. Subscription (OAuth) credentials are
    // rejected for anything that doesn't look like the official client, so this
    // is the only payload worth replaying when no live template exists yet.
    return { path: '/v1/messages', model: 'claude-sonnet-5', version: '2023-06-01', beta: 'oauth-2025-04-20', system: [{ type: 'text', text: "You are Claude Code, Anthropic's official CLI for Claude." }], userAgent: 'claude-cli/2.1.260 (external, cli)', query: '?beta=true', elicitsModelWeekly: false };
  },
  captureProbe(path, headers, body, sawModelWeekly) {
    if (!path.startsWith('/v1/messages')) return null;
    let parsed: { model?: unknown; system?: unknown };
    try { parsed = JSON.parse(body.toString('utf8')) as { model?: unknown; system?: unknown }; } catch { return null; }
    if (typeof parsed.model !== 'string') return null;
    const query = path.includes('?') ? path.slice(path.indexOf('?')) : '';
    return {
      path: '/v1/messages', model: parsed.model, version: headers.get('anthropic-version') || '2023-06-01',
      beta: headers.get('anthropic-beta'), system: parsed.system ?? null,
      userAgent: headers.get('user-agent'), query, elicitsModelWeekly: sawModelWeekly,
    };
  },
  probeRequest(template, credential) {
    const headers: Record<string, string> = {
      'content-type': 'application/json', 'anthropic-version': template.version,
      authorization: `Bearer ${credential.accessToken}`,
    };
    if (template.beta) headers['anthropic-beta'] = template.beta;
    // Upstream gates newer models on the client version in the user-agent, so a
    // template captured from an older client cannot probe the Fable window it is
    // meant to measure (400 "version X or newer is required"). Float the version
    // to the floor the model needs while preserving the captured client shape.
    const agent = template.userAgent || 'claude-cli/2.1.260 (external, cli)';
    const version = /claude-cli\/(\d+)\.(\d+)\.(\d+)/.exec(agent);
    const tooOld = !version || Number(version[1]) < 2 || (Number(version[1]) === 2 && (Number(version[2]) < 1 || (Number(version[2]) === 1 && Number(version[3]) < 251)));
    headers['user-agent'] = tooOld ? agent.replace(/claude-cli\/[\d.]+/, 'claude-cli/2.1.260') : agent;
    const payload: Record<string, unknown> = { model: template.model, max_tokens: 1, messages: [{ role: 'user', content: 'x' }] };
    if (template.system) payload.system = template.system;
    return { url: `https://api.anthropic.com${template.path}${template.query}`, headers, body: JSON.stringify(payload) };
  },
  async fetchProfile(credential) {
    const response = await fetch('https://api.anthropic.com/api/oauth/profile', { headers: { authorization: `Bearer ${credential.accessToken}`, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Claude profile failed (${response.status})`);
    const data = await response.json() as { account?: { has_claude_max?: boolean; has_claude_pro?: boolean }; organization?: { subscription_status?: string; subscription_created_at?: string; rate_limit_tier?: string; organization_type?: string } };
    return { status: data.organization?.subscription_status ?? null, createdAt: data.organization?.subscription_created_at ?? null, rateLimitTier: data.organization?.rate_limit_tier ?? null, orgType: data.organization?.organization_type ?? null, hasClaudeMax: data.account?.has_claude_max ?? null, hasClaudePro: data.account?.has_claude_pro ?? null, fetchedAt: Date.now() };
  },
  async fetchUsage(credential, userAgent) {
    const headers = { authorization: `Bearer ${credential.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' };
    // The reset-ticket grants come back only with ?cedar_ember=1 and Claude Code's client
    // headers: the user-agent the relay learned from the live client, else a known-good one.
    if (Date.now() >= (ticketsRefusedUntil.get(credential.accountId) ?? 0)) {
      const agent = userAgent && /^claude-cli\//.test(userAgent) ? userAgent : TICKETS_USER_AGENT;
      const response = await fetch(`${CLAUDE_USAGE_URL}?cedar_ember=1`, { headers: { ...headers, 'user-agent': agent, 'x-app': 'cli' }, signal: AbortSignal.timeout(15_000) });
      // The tickets are extra: if that request form is refused (400/403/404), read the quota the
      // plain way and stop asking for a while, so every poll does not cost two requests. Not on
      // 401 (dead token), 429 (rate limited) or 5xx (outage): a second call there only adds load.
      if (![400, 403, 404].includes(response.status)) {
        if (!response.ok) throw await usageReadError(response);
        return claudeUsageQuota(await response.json() as Parameters<typeof claudeUsageQuota>[0]);
      }
      await response.body?.cancel();
      const plain = await fetch(CLAUDE_USAGE_URL, { headers, signal: AbortSignal.timeout(15_000) });
      if (!plain.ok) throw await usageReadError(plain, `${response.status}, then ${plain.status}`);
      // Only now is it the ticket form that was refused: the same token reads the plain form fine.
      ticketsRefusedUntil.set(credential.accountId, Date.now() + TICKETS_RETRY_MS);
      return claudeUsageQuota(await plain.json() as Parameters<typeof claudeUsageQuota>[0]);
    }
    const response = await fetch(CLAUDE_USAGE_URL, { headers, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw await usageReadError(response);
    return claudeUsageQuota(await response.json() as Parameters<typeof claudeUsageQuota>[0]);
  },
};

export const codexProvider: Provider = {
  id: 'codex', label: 'Codex', upstreamBase: 'https://chatgpt.com/backend-api',
  normalizePath(path) {
    const pathname = new URL(path, 'http://localhost').pathname;
    if (['/responses', '/v1/responses', '/codex/responses', '/v1/codex/responses'].includes(pathname)) return '/codex/responses';
    if (['/models', '/v1/models'].includes(pathname)) return '/models';
    return null;
  },
  buildHeaders(incoming, account) {
    const headers = outboundHeaders(incoming);
    headers.set('authorization', `Bearer ${account.credential.accessToken}`);
    headers.set('chatgpt-account-id', account.credential.accountId);
    headers.set('openai-beta', 'responses=experimental');
    headers.set('originator', 'codex_cli_rs');
    return headers;
  },
  rewriteBody(body) { return body; },
  // Codex sends its thread id as a plain `session-id` header; the window id is
  // the same id with a `:N` window suffix. The body keys are the Responses
  // API's own conversation handles, for a client that chains on those instead:
  // prompt_cache_key is fixed for a session by design, previous_response_id
  // changes every turn, so the former must win or such a client never sticks.
  sessionKey(headers, body) {
    const fromHeaders = sessionId(headers.get('session-id')) ?? sessionId(headers.get('x-codex-window-id')?.replace(/:\d+$/, ''));
    if (fromHeaders) return fromHeaders;
    if (body.length === 0) return null;
    try { const value = JSON.parse(body.toString('utf8')) as Record<string, unknown>; return sessionId(value.prompt_cache_key) ?? sessionId(value.previous_response_id); } catch { return null; }
  },
  readQuota(headers) {
    const codexWindows = ['primary', 'secondary'].flatMap((window) => {
      const rawUsed = headers.get(`x-codex-${window}-used-percent`);
      if (rawUsed === null || rawUsed.trim() === '') return [];
      const used = Number(rawUsed);
      if (!Number.isFinite(used)) return [];
      const after = Number(headers.get(`x-codex-${window}-reset-after-seconds`));
      const at = headers.get(`x-codex-${window}-reset-at`);
      let reset: number | null = Number.isFinite(after) && after > 0 ? Date.now() + after * 1000 : null;
      if (reset === null && at) { const numeric = Number(at); const parsed = /^\d+$/.test(at) ? (numeric < 10_000_000_000 ? numeric * 1000 : numeric) : Date.parse(at); reset = Number.isFinite(parsed) ? parsed : null; }
      // The window's own length, so the dashboard can name it by what it is (a
      // 5-hour or weekly bucket) instead of "primary"/"secondary".
      const span = Number(headers.get(`x-codex-${window}-window-minutes`));
      return [{ name: window, usage: Math.max(0, Math.min(1, used / 100)), reset, minutes: Number.isFinite(span) && span > 0 ? span : null }];
    });
    if (codexWindows.length) {
      const binding = codexWindows.sort((a, b) => b.usage - a.usage)[0]!;
      return { routingUsage: binding.usage, routingResetsAt: binding.reset, windows: Object.fromEntries(codexWindows.map((window) => [window.name, { usage: window.usage, resetsAt: window.reset, minutes: window.minutes }])) };
    }
    const remaining = Number(headers.get('x-ratelimit-remaining-requests'));
    const limit = Number(headers.get('x-ratelimit-limit-requests'));
    const usage = Number.isFinite(remaining) && Number.isFinite(limit) && limit > 0 ? 1 - remaining / limit : null;
    const resetRaw = headers.get('x-ratelimit-reset-requests');
    const resetsAt = resetRaw ? Date.parse(resetRaw) : Number.NaN;
    return usage !== null || Number.isFinite(resetsAt) ? { routingUsage: usage, routingResetsAt: Number.isFinite(resetsAt) ? resetsAt : null, windows: { requests: { usage, resetsAt: Number.isFinite(resetsAt) ? resetsAt : null } } } : null;
  },
  classifyFailure(status, headers, body) {
    if (status === 401) return { kind: 'auth', retryAfterMs: 0 };
    if (status === 403) return { kind: 'forbidden', retryAfterMs: 30 * 60_000 };
    if (status === 429) {
      let codes: string[] = [];
      try {
        const parsed = JSON.parse(body);
        codes = [parsed?.error?.code, parsed?.error?.type, parsed?.code].filter((v): v is string => typeof v === 'string');
      } catch { codes = [body.trim()]; }
      const exhausted = codes.some((code) => /^(usage_limit_reached|insufficient_quota|quota_exceeded|credit_balance_exhausted|organization_spend_limit_exceeded|project_spend_limit_exceeded|organization_usage_limit_exceeded)$/.test(code)) ||
        ['primary', 'secondary'].some((window) => {
          const used = headers.get(`x-codex-${window}-used-percent`);
          return used !== null && Number(used) >= 100;
        });
      // Codex sends no retry-after when a weekly window is spent, so the generic
      // 60s fallback used to un-bench an account ~2.9 days early and retry it
      // once a minute forever. The real reset rides on the window headers (and
      // is echoed in the body); fall back only when upstream named no reset.
      return { kind: exhausted ? 'quota' : 'transient', retryAfterMs: exhausted ? codexResetMs(headers, body) : retryAfter(headers) };
    }
    if (status >= 500) return { kind: 'transient', retryAfterMs: retryAfter(headers, 1_000) };
    return { kind: 'fatal', retryAfterMs: 0 };
  },
  async refresh(credential: OAuthCredential) {
    if (!credential.refreshToken) throw new Error('No Codex refresh token');
    const data = await tokenRefresh('https://auth.openai.com/oauth/token', 'application/x-www-form-urlencoded', new URLSearchParams({ grant_type: 'refresh_token', refresh_token: credential.refreshToken, client_id: 'app_EMoamEEZ73f0CkXaXp7hrann' }).toString());
    return { ...credential, accessToken: String(data.access_token), refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : credential.refreshToken, expiresAt: expiry(data) };
  },
  async fetchProfile(credential) {
    // ChatGPT has no profile endpoint for Codex, but the plan is carried in the
    // access token's auth claim, so decode it rather than leaving the row blank.
    // A live response header (x-codex-plan-type) supersedes this when one
    // arrives — see readQuota's planFromHeaders.
    const part = credential.accessToken.split('.')[1];
    let plan: string | null = null;
    if (part) {
      try {
        const claims = JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;
        const auth = claims['https://api.openai.com/auth'] as Record<string, unknown> | undefined;
        if (auth && typeof auth.chatgpt_plan_type === 'string') plan = auth.chatgpt_plan_type;
      } catch { /* opaque token */ }
    }
    return { status: 'active', createdAt: null, rateLimitTier: plan, orgType: null, hasClaudeMax: null, hasClaudePro: null, fetchedAt: Date.now() };
  },
  defaultProbe() {
    // The model the Codex CLI defaults to; the backend rejects the ChatGPT-
    // unsupported ones outright, so this is the shape a real session sends.
    return { path: '/codex/responses', model: 'gpt-6-astra', version: '', beta: 'responses=experimental', system: null, userAgent: 'codex_cli_rs/0.154.0', query: '', elicitsModelWeekly: false };
  },
  captureProbe(path, headers, body) {
    if (path !== '/codex/responses') return null;
    let parsed: { model?: unknown; instructions?: unknown };
    try { parsed = JSON.parse(body.toString('utf8')) as { model?: unknown; instructions?: unknown }; } catch { return null; }
    if (typeof parsed.model !== 'string') return null;
    return {
      path: '/codex/responses', model: parsed.model, version: '', beta: headers.get('openai-beta'),
      system: parsed.instructions ?? null, userAgent: headers.get('user-agent'), query: '', elicitsModelWeekly: false,
    };
  },
  probeRequest(template, credential) {
    const headers: Record<string, string> = {
      'content-type': 'application/json', authorization: `Bearer ${credential.accessToken}`,
      'chatgpt-account-id': credential.accountId, 'openai-beta': template.beta || 'responses=experimental',
      originator: 'codex_cli_rs',
    };
    if (template.userAgent) headers['user-agent'] = template.userAgent;
    // The Codex backend rejects anything but a streaming, unstored request and
    // does not accept max_output_tokens at all ("Unsupported parameter"), so the
    // probe cannot be capped the way the Claude one is. Quota headers arrive on
    // the response head, so the body is dropped without being read.
    headers.accept = 'text/event-stream';
    const payload: Record<string, unknown> = { model: template.model, input: [{ role: 'user', content: 'x' }], stream: true, store: false };
    if (template.system) payload.instructions = template.system;
    return { url: `https://chatgpt.com/backend-api${template.path}`, headers, body: JSON.stringify(payload) };
  },
  async fetchUsage(credential) {
    const response = await fetch('https://chatgpt.com/backend-api/wham/usage', { headers: { authorization: `Bearer ${credential.accessToken}`, 'chatgpt-account-id': credential.accountId }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw Object.assign(new Error(`Codex usage failed (${response.status})`), { status: response.status });
    return codexUsageQuota(await response.json() as Parameters<typeof codexUsageQuota>[0]);
  },
};

// The Grok CLI's public OAuth client (PKCE, no secret) — the key its auth.json
// files the session under, and what a refresh must name.
export const GROK_CLIENT_ID = 'b1a00492-073a-47ea-816f-4c329264a828';
const GROK_UPSTREAM = 'https://cli-chat-proxy.grok.com';
// 429 codes the Grok CLI itself treats as "plan spent" rather than "slow down".
const GROK_QUOTA_CODES = /^(usage_limit_reached|usage_pool_exhausted|quota_exceeded|insufficient_quota)$/;

// Grok's /v1/billing?format=credits, the read-out behind its /usage screen:
// one weekly window as a percentage, with the period it belongs to. A period
// with nothing used yet (a fresh week, or right after a plan upgrade) leaves
// creditUsagePercent out entirely, so a known period without it reads as 0%.
interface GrokBillingPeriod { start?: string | null; end?: string | null }
export function grokUsageQuota(data: { config?: { creditUsagePercent?: number | null; currentPeriod?: GrokBillingPeriod | null; billingPeriodStart?: string | null; billingPeriodEnd?: string | null } | null }): QuotaSnapshot | null {
  const config = data.config;
  const start = timestamp(config?.currentPeriod?.start ?? config?.billingPeriodStart ?? null);
  const end = timestamp(config?.currentPeriod?.end ?? config?.billingPeriodEnd ?? null);
  const reported = config?.creditUsagePercent;
  const percent = typeof reported === 'number' && Number.isFinite(reported) ? reported : reported == null && end !== null ? 0 : null;
  if (percent === null) return null;
  const usage = Math.max(0, Math.min(1, percent / 100));
  const minutes = start !== null && end !== null && end > start ? Math.round((end - start) / 60_000) : null;
  return { routingUsage: usage, routingResetsAt: end, windows: { weekly: { usage, resetsAt: end, minutes } } };
}

export const grokProvider: Provider = {
  id: 'grok', label: 'Grok', upstreamBase: GROK_UPSTREAM,
  // A relayed Grok CLI runs on an API key (the client token), which limits it
  // to model listing and model calls; nothing else needs an account.
  normalizePath(path) {
    const { pathname, search } = new URL(path, 'http://localhost');
    return ['/v1/responses', '/v1/chat/completions', '/v1/models'].includes(pathname) ? pathname + search : null;
  },
  buildHeaders(incoming, account) {
    const headers = outboundHeaders(incoming);
    headers.set('authorization', `Bearer ${account.credential.accessToken}`);
    headers.set('x-xai-token-auth', 'xai-grok-cli');
    return headers;
  },
  rewriteBody(body) { return body; },
  // The conversation group is fixed for a Grok session; prompt_cache_key backs
  // it up for a request that carries no header.
  sessionKey(headers, body) {
    const fromHeaders = sessionId(headers.get('x-grok-conv-group-id')) ?? sessionId(headers.get('x-grok-session-id'));
    if (fromHeaders) return fromHeaders;
    if (body.length === 0) return null;
    try { return sessionId((JSON.parse(body.toString('utf8')) as Record<string, unknown>).prompt_cache_key); } catch { return null; }
  },
  // Responses carry only per-minute x-ratelimit-* figures, not the plan's
  // weekly limit; that comes from fetchUsage.
  readQuota() { return null; },
  classifyFailure(status, headers, body) {
    if (status === 401) return { kind: 'auth', retryAfterMs: 0 };
    if (status === 403) return { kind: 'forbidden', retryAfterMs: 30 * 60_000 };
    if (status === 429) {
      let codes: string[] = [];
      try { const parsed = JSON.parse(body); codes = [parsed?.error?.code, parsed?.error?.type, parsed?.code, parsed?.error_type].filter((v): v is string => typeof v === 'string'); } catch { codes = [body.trim()]; }
      // A spent plan names no retry-after we have seen; an hour keeps the account
      // benched without re-trying it every minute, and the usage sweep clears it
      // as soon as the weekly window is read as reset.
      return codes.some((code) => GROK_QUOTA_CODES.test(code)) ? { kind: 'quota', retryAfterMs: retryAfter(headers, 3_600_000) } : { kind: 'transient', retryAfterMs: retryAfter(headers) };
    }
    if (status >= 500) return { kind: 'transient', retryAfterMs: retryAfter(headers, 1_000) };
    return { kind: 'fatal', retryAfterMs: 0 };
  },
  async refresh(credential: OAuthCredential) {
    if (!credential.refreshToken) throw new Error('No Grok refresh token');
    const data = await tokenRefresh('https://auth.x.ai/oauth2/token', 'application/x-www-form-urlencoded', new URLSearchParams({ grant_type: 'refresh_token', refresh_token: credential.refreshToken, client_id: GROK_CLIENT_ID }).toString());
    return { ...credential, accessToken: String(data.access_token), refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : credential.refreshToken, expiresAt: expiry(data) };
  },
  async fetchUsage(credential) {
    const response = await fetch(`${GROK_UPSTREAM}/v1/billing?format=credits`, { headers: { authorization: `Bearer ${credential.accessToken}`, 'x-xai-token-auth': 'xai-grok-cli' }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw Object.assign(new Error(`Grok usage failed (${response.status})`), { status: response.status });
    return grokUsageQuota(await response.json() as Parameters<typeof grokUsageQuota>[0]);
  },
  async fetchProfile(credential) {
    // xAI has no plan endpoint the CLI token can reach; the plan rides in the
    // access token's numeric `tier` claim, fixed when the token was issued — so
    // a plan change shows only once the token is next refreshed.
    const part = credential.accessToken.split('.')[1];
    let tier: string | null = null;
    if (part) {
      try {
        const claims = JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;
        if (typeof claims.tier === 'number' || typeof claims.tier === 'string') tier = String(claims.tier);
      } catch { /* opaque token */ }
    }
    return { status: 'active', createdAt: null, rateLimitTier: tier, orgType: null, hasClaudeMax: null, hasClaudePro: null, fetchedAt: Date.now() };
  },
};

export const providers: Record<ProviderId, Provider> = { claude: claudeProvider, codex: codexProvider, grok: grokProvider };
