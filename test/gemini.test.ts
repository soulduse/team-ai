import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFrame } from '../src/frame.js';
import { agyCandidates, currentWindow, geminiHasNews, geminiIntervalMs, geminiNewlyFailed, geminiReadingState, MIN_GEMINI_INTERVAL_MS, DEFAULT_GEMINI_INTERVAL_MS, parseAgyUsage, readGeminiUsage } from '../src/gemini.js';
import { defaultConfig } from '../src/storage.js';
import type { PersistedState } from '../src/types.js';
import { buildUsageReport, formatUsageTable } from '../src/usage.js';

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const NOW = Date.UTC(2026, 11, 8, 6, 0, 0);
// The shape `agy usage --json` printed on 2026-12-08 (agy 1.5.25), trimmed.
const AGY_OUTPUT = JSON.stringify({
  conversation_id: '', status: 'SUCCESS', response: 'Gemini Models\tWeekly Limit Remaining\t98%',
  usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  command: { name: 'usage', data: { description: 'Within each group, models share a weekly limit and a 5-hour limit.', groups: [
    { name: 'Gemini Models', description: 'Models within this group: Gemini 4 Neon', buckets: [
      { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.75, reset_time: '2026-12-13T04:06:36Z' },
      { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1, reset_time: '2026-12-08T11:36:58Z' },
    ] },
    { name: 'Claude and GPT models', buckets: [
      { id: '3p-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
      { id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
    ] },
  ] } },
});

test('agy usage output becomes groups of spent-share windows', () => {
  const groups = parseAgyUsage(AGY_OUTPUT);
  assert.deepEqual(groups.map((group) => group.name), ['Gemini Models', 'Claude and GPT models']);
  assert.deepEqual(groups[0]!.windows.weekly, { usage: 0.25, resetsAt: Date.parse('2026-12-13T04:06:36Z'), minutes: 10080 });
  assert.deepEqual(groups[0]!.windows['5h'], { usage: 0, resetsAt: Date.parse('2026-12-08T11:36:58Z'), minutes: 300 });
  // A reset at the epoch is "never used", not a reset in 1970.
  assert.equal(groups[1]!.windows.weekly!.resetsAt, null);
});

test('agy usage that did not succeed is an error, not an empty reading', () => {
  assert.throws(() => parseAgyUsage(JSON.stringify({ status: 'ERROR' })), /agy usage: ERROR/);
  // Anything but a short status code stays out of the error text.
  assert.throws(() => parseAgyUsage(JSON.stringify({ status: 'quota for someone@example.com exceeded' })), /^Error: agy usage: bad status$/);
  assert.throws(() => parseAgyUsage(JSON.stringify({ status: 'SUCCESS', command: { data: {} } })), /no groups/);
});

test('a failed read keeps the last figures and says why', async () => {
  const first = await readGeminiUsage(null, undefined, async (command, args) => { assert.equal(command, 'agy'); assert.deepEqual(args, ['usage', '--json']); return AGY_OUTPUT; }, NOW);
  assert.equal(first.error, null); assert.equal(first.measuredAt, NOW); assert.equal(first.groups.length, 2);
  const timedOut = await readGeminiUsage(first, undefined, async () => { throw Object.assign(new Error('killed'), { killed: true }); }, NOW + 60_000);
  assert.equal(timedOut.error, 'timeout'); assert.equal(timedOut.measuredAt, NOW); assert.deepEqual(timedOut.groups, first.groups);
  const garbled = await readGeminiUsage(first, undefined, async () => 'not json', NOW);
  assert.equal(garbled.error, 'unreadable output');
});

test('agy not installed is reported as missing so the server stops asking', async () => {
  const reading = await readGeminiUsage(null, { command: '/nowhere/agy' }, async (command) => { assert.equal(command, '/nowhere/agy'); throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); });
  assert.equal(reading.missing, true); assert.equal(reading.error, 'agy not found');
});

function geminiState(): PersistedState {
  return { version: 1, accounts: {}, gemini: { groups: parseAgyUsage(AGY_OUTPUT), measuredAt: NOW, error: null } };
}

test('the dashboard draws a read-only Gemini section with one row per model group', (t) => {
  t.mock.method(Date, 'now', () => NOW);
  const config = defaultConfig();
  const lines = buildFrame(config, geminiState(), { width: 120, selectedId: null, mode: 'normal', message: '', sortByHeadroom: true }).map((line) => line.replace(ANSI, ''));
  const start = lines.findIndex((line) => line.includes('Gemini usage (agy, read only)'));
  assert.ok(start > 0);
  assert.match(lines[start + 1]!, /model group\s+1w limit\s+5h limit/);
  assert.match(lines[start + 2]!, /Gemini Models\s+.*25%/);
  assert.match(lines[start + 3]!, /Claude and GPT models/);
  assert.ok(lines.every((line) => line.length === 120));
  // Hidden from the `v` menu, and absent when agy was never read.
  const hidden = { ...config, display: { hidden: ['section:gemini' as const] } };
  assert.ok(!buildFrame(hidden, geminiState(), { width: 120, selectedId: null, mode: 'normal', message: '', sortByHeadroom: true }).some((line) => line.includes('Gemini usage')));
  assert.ok(!buildFrame(config, { version: 1, accounts: {} }, { width: 120, selectedId: null, mode: 'normal', message: '', sortByHeadroom: true }).some((line) => line.includes('Gemini usage')));
});

test('R shows agy being read on the Gemini rows: spinner, then updated or why not', () => {
  const config = defaultConfig();
  const draw = (remeasure: Parameters<typeof buildFrame>[2]['remeasure']): string => buildFrame(config, geminiState(), { width: 120, selectedId: null, mode: 'normal', message: '', sortByHeadroom: true, remeasure }).map((line) => line.replace(ANSI, '')).find((line) => line.includes('Gemini Models')) ?? '';
  const startedAt = Date.now() - 1_000;
  const before = { checkedAt: startedAt - 60_000, measuredAt: startedAt - 60_000, failure: null };
  assert.match(draw({ startedAt, finishedAt: null, tick: 2, live: {}, gemini: before }), /⠹ reading/);
  assert.match(draw({ startedAt, finishedAt: null, tick: 2, live: {}, gemini: { checkedAt: Date.now(), measuredAt: Date.now(), failure: null } }), /✓ updated/);
  assert.match(draw({ startedAt, finishedAt: Date.now(), tick: 2, live: {}, gemini: { ...before, checkedAt: Date.now(), failure: 'timeout' } }), /✗ timeout/);
  assert.match(draw({ startedAt, finishedAt: Date.now(), tick: 2, live: {}, gemini: before }), /✗ no reading/);
});

test('every agy read, failed or not, records when it finished', async () => {
  const ok = await readGeminiUsage(null, undefined, async () => AGY_OUTPUT, NOW);
  assert.ok((ok.checkedAt ?? 0) >= NOW);
  const failed = await readGeminiUsage(ok, undefined, async () => { throw Object.assign(new Error('killed'), { killed: true }); }, NOW + 60_000);
  assert.ok((failed.checkedAt ?? 0) >= NOW + 60_000); assert.equal(failed.measuredAt, NOW);
  // What the server keeps carries checkedAt through to GET /usage, minus `missing`.
  const kept = geminiReadingState({ ...failed, missing: true });
  assert.equal(kept.checkedAt, failed.checkedAt); assert.ok(!('missing' in kept));
  assert.equal(buildUsageReport(defaultConfig(), { version: 1, accounts: {}, gemini: kept }, { source: 'state', now: NOW + 60_000 }).gemini!.checkedAt, new Date(failed.checkedAt!).toISOString());
});

test('the usage report carries Gemini, and a lapsed window reads as full', () => {
  const report = buildUsageReport(defaultConfig(), geminiState(), { source: 'state', now: NOW });
  assert.equal(report.gemini!.measuredAt, new Date(NOW).toISOString());
  assert.equal(report.gemini!.groups[0]!.windows.weekly!.usage, 0.25);
  assert.match(formatUsageTable(report), /gemini \(agy, read only\)[\s\S]*Gemini Models {2}weekly 25%/);
  const later = buildUsageReport(defaultConfig(), geminiState(), { source: 'state', now: Date.parse('2026-12-14T00:00:00Z') });
  assert.deepEqual(later.gemini!.groups[0]!.windows.weekly, { usage: 0, resetsAt: null, resetsInMs: null, minutes: 10080 });
  assert.equal(buildUsageReport(defaultConfig(), { version: 1, accounts: {} }, { source: 'state', now: NOW }).gemini, null);
});

test('a mistyped interval cannot make agy run back to back', () => {
  assert.equal(geminiIntervalMs(undefined), DEFAULT_GEMINI_INTERVAL_MS);
  assert.equal(geminiIntervalMs({ intervalMs: 0 }), MIN_GEMINI_INTERVAL_MS);
  assert.equal(geminiIntervalMs({ intervalMs: 10 }), MIN_GEMINI_INTERVAL_MS);
  assert.equal(geminiIntervalMs({ intervalMs: '600000' as unknown as number }), DEFAULT_GEMINI_INTERVAL_MS);
  assert.equal(geminiIntervalMs({ intervalMs: 15 * 60_000 }), 15 * 60_000);
});

test('a window past its reset reads as full on the dashboard too', () => {
  const window = { usage: 1, resetsAt: NOW - 1, minutes: 300 };
  assert.deepEqual(currentWindow(window, NOW), { usage: 0, resetsAt: null, minutes: 300 });
  assert.equal(currentWindow({ usage: 0.5, resetsAt: NOW + 1 }, NOW).usage, 0.5);
  const state: PersistedState = { version: 1, accounts: {}, gemini: { groups: [{ name: 'Gemini Models', windows: { '5h': { usage: 1, resetsAt: Date.now() - 1, minutes: 300 } } }], measuredAt: NOW, error: null } };
  const row = buildFrame(defaultConfig(), state, { width: 120, selectedId: null, mode: 'normal', message: '', sortByHeadroom: true }).map((line) => line.replace(ANSI, '')).find((line) => line.includes('Gemini Models'))!;
  assert.match(row, / 0% /); assert.doesNotMatch(row, /100%/);
});

test('only a new failure is news', () => {
  const ok = { groups: [], measuredAt: NOW, error: null };
  const failed = { groups: [], measuredAt: NOW, error: 'timeout' };
  assert.equal(geminiNewlyFailed(failed, ok), true);
  assert.equal(geminiNewlyFailed(failed, failed), false);
  assert.equal(geminiNewlyFailed(ok, failed), false);
  assert.equal(geminiHasNews(ok), false); assert.equal(geminiHasNews(failed), true); assert.equal(geminiHasNews(undefined), false);
});

test('with no command configured, agy is also looked for in ~/.local/bin', async () => {
  assert.deepEqual(agyCandidates(undefined, '/home/u'), ['agy', '/home/u/.local/bin/agy']);
  assert.deepEqual(agyCandidates({ command: '/opt/agy' }, '/home/u'), ['/opt/agy']);
  const tried: string[] = [];
  const reading = await readGeminiUsage(null, undefined, async (command) => {
    tried.push(command);
    if (command === 'agy') throw Object.assign(new Error('spawn agy ENOENT'), { code: 'ENOENT' });
    return AGY_OUTPUT;
  }, NOW);
  assert.equal(reading.error, null); assert.equal(tried.length, 2); assert.match(tried[1]!, /\.local\/bin\/agy$/);
  // A configured command is the only one tried.
  const configured = await readGeminiUsage(null, { command: '/opt/agy' }, async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }, NOW);
  assert.equal(configured.missing, true);
});
