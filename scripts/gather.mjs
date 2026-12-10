#!/usr/bin/env node
// Phase 0: resolve whatever the engineer pasted to a shopper, pull their BFF / hosting-api / diablo-api
// activity (read-only), join it on trace.id and write compact facts for the analysis agents.
//
//   node scripts/gather.mjs "<shopper | account guid | request id | trace id | text>" [--issue "..."] [--days 7] [--id <caseId>]
//
// Prints a JSON summary on stdout. Never prints or stores cookies, auth headers or query strings.
import { execFile, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPOS, loadCatalog, routeMatcher, toolMatcher } from './catalog.mjs';
import { filesMain, grepMain } from './code.mjs';
import { PHASES, caseDir, config, configuredEnvs, dashboardUrl, detectIdentifier, esRequest, kibanaBase, newId, openDashboard, readReport, saveReport, search, writeJson } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BOOLEAN_FLAGS = ['--open'];
const raw = args.find((a, i) => !a.startsWith('--') && !(args[i - 1]?.startsWith('--') && !BOOLEAN_FLAGS.includes(args[i - 1])));
if (!raw) {
  console.error('usage: gather.mjs "<identifier>" [--issue "..."] [--days 7] [--env auto|prod|nonprod] [--id <caseId>] [--open]');
  process.exit(2);
}

let cfg, bff, api, idx;
const useEnv = (name) => {
  cfg = config(name);
  ({ bff, api } = cfg.clusters);
  idx = cfg.index;
};
useEnv(opt('env', 'auto') === 'auto' ? configuredEnvs()[0] ?? 'nonprod' : opt('env'));
const days = Number(opt('days', 7));
const issue = opt('issue', '');
const now = new Date();
const window = { from: new Date(now.getTime() - days * 86400000).toISOString(), to: now.toISOString() };
const inWindow = { range: { '@timestamp': { gte: window.from, lte: window.to } } };

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ms = (us) => (us == null ? null : Math.round(us / 1000));
const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const first = (v) => arr(v)[0];
/** Reads `a.b.c` from ES `_source`, which may nest objects or keep dotted keys. */
const get = (o, p) => {
  if (o == null) return undefined;
  if (p in o) return o[p];
  const parts = p.split('.');
  for (let i = 1; i < parts.length; i++) {
    const head = parts.slice(0, i).join('.');
    if (o[head] != null && typeof o[head] === 'object') {
      const v = get(o[head], parts.slice(i).join('.'));
      if (v !== undefined) return v;
    }
  }
  return undefined;
};

let catalog = null;
let routeOf = (p = '') => p;
let catalogTool = () => null;
/** The widget for a route; routes no widget owns on main are named by their hosting-api resource or BFF prefix. */
const toolOf = (route) => catalogTool(route) ?? route.match(/\/v1\/accounts\/[^/]+\/([a-z0-9_-]+)/)?.[1] ?? route.match(/\/api\/(?:hosting\/)?([a-z0-9-]+)/)?.[1] ?? null;
/** Loads the catalog (scanned from origin/main) once the repos are fetched. */
const useCatalog = () => {
  try {
    catalog = loadCatalog();
    routeOf = routeMatcher(catalog);
    catalogTool = toolMatcher(catalog);
  } catch (err) {
    console.error(`catalog unavailable (${err.message}); routes keep generic placeholders`);
    routeOf = routeMatcher(null);
  }
};

// Local clones are often on feature branches; the code that runs is main. Fetch origin/main (read-only for the
// remote) so recent commits and the code agent's references come from main, not from unmerged work.
const CODE_REPOS = Object.values(REPOS);
const git = (repo, gitArgs, timeout = 20000) =>
  new Promise((done) => execFile('git', ['-C', path.join(cfg.workspace, repo), ...gitArgs], { encoding: 'utf8', timeout }, (err, out) => done(err ? null : out.trim())));
const repoStatePromise = Promise.all(
  CODE_REPOS.map(async (repo) => {
    const remote = await git(repo, ['remote', 'get-url', 'origin'], 5000);
    if (!remote) return { repo, present: false };
    const fetched = (await git(repo, ['fetch', '--quiet', 'origin', 'main'])) !== null;
    const [branch, main, counts] = await Promise.all([
      git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], 5000),
      git(repo, ['rev-parse', '--short', 'origin/main'], 5000),
      git(repo, ['rev-list', '--left-right', '--count', 'origin/main...HEAD'], 5000),
    ]);
    const [behind, ahead] = (counts ?? '0 0').split(/\s+/).map(Number);
    return { repo, present: true, github: remote.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?$/)?.[1] ?? null, branch, main, fetched, ahead, behind };
  })
);

/** Recent commits on main touching a widget's code in each layer. */
const recentChanges = (widget) => {
  const since = new Date(new Date(window.from).getTime() - 7 * 86400000).toISOString();
  const ws = cfg.workspace;
  const targets = [
    widget.uiApp,
    widget.shell,
    ...widget.bffRouters,
    ...widget.bffControllers,
    ...widget.bffServices,
    ...widget.apiPackages.map((p) => `hosting-api/${p}`),
  ].filter(Boolean);
  const byRepo = {};
  for (const t of targets) {
    const [repo, ...rest] = t.split('/');
    (byRepo[repo] ??= []).push(rest.join('/'));
  }
  const out = [];
  for (const [repo, paths] of Object.entries(byRepo)) {
    try {
      const ref = repos.find((r) => r.repo === repo)?.main ? 'origin/main' : 'HEAD';
      const log = execFileSync('git', ['-C', path.join(ws, repo), 'log', ref, `--since=${since}`, '-n', '8', '--date=iso-strict', '--pretty=%h%x09%ad%x09%an%x09%s', '--', ...paths], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const line of log.trim().split('\n').filter(Boolean)) {
        const [sha, date, author, subject] = line.split('\t');
        out.push({ repo, sha, date, author, subject });
      }
    } catch {
      /* repo missing locally */
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
};

const safe = async (label, fn, problems) => {
  try {
    return await fn();
  } catch (err) {
    problems.push(`${label}: ${err.message}`);
    return null;
  }
};

const shopperHeaderQuery = (shopper) => ({
  bool: {
    should: [
      { term: { 'http.request.headers.X-Shopper-Id': shopper } },
      { term: { 'http.request.headers.X-Rl-Shopper-Id': shopper } },
      { term: { 'user.id': shopper } },
    ],
    minimum_should_match: 1,
  },
});

// ------------------------------------------------------------------ resolve

const resolve = async (problems) => {
  const id = detectIdentifier(raw);
  const out = { input: id, shopperId: null, matched: [] };
  if (id.type === 'shopper') {
    out.shopperId = id.value;
    out.matched.push({ type: 'shopper', value: id.value });
    return out;
  }
  if (id.type === 'fullstory-url') return out;

  const apiQuery =
    id.type === 'uuid'
      ? { bool: { should: [{ term: { request_id: id.value } }, { wildcard: { path: `*${id.value}*` } }], minimum_should_match: 1 } }
      : id.type === 'trace'
        ? { term: { 'trace.id': id.value } }
        : { query_string: { query: `"${id.value.replace(/"/g, '\\"')}"`, lenient: true } };

  const res = await safe('resolve (hosting-api)', () =>
    search(api, idx.apiLogs, { size: 1, sort: [{ '@timestamp': 'desc' }], _source: ['shopper_id', 'path', 'request_id'], query: { bool: { filter: [{ exists: { field: 'shopper_id' } }, apiQuery] } } }),
  problems);
  const hit = res?.hits?.hits?.[0]?._source;
  if (hit?.shopper_id) {
    out.shopperId = String(hit.shopper_id);
    if (id.type === 'uuid') out.matched.push({ type: hit.request_id === id.value ? 'request id' : 'account', value: id.value });
    else out.matched.push({ type: id.type === 'trace' ? 'trace id' : 'text', value: id.value });
    return out;
  }
  let traceIds = id.type === 'trace' ? [id.value] : [];
  if (id.type === 'text') {
    const e = await safe('resolve (BFF errors)', () =>
      search(bff, idx.bffErrors, {
        size: 20,
        sort: [{ '@timestamp': 'desc' }],
        _source: ['trace.id'],
        query: {
          bool: {
            filter: [inWindow, { exists: { field: 'trace.id' } }],
            should: ['error.exception.message', 'error.log.message', 'error.culprit'].map((f) => ({ match_phrase: { [f]: id.value } })),
            minimum_should_match: 1,
          },
        },
      }),
    problems);
    traceIds = [...new Set((e?.hits?.hits ?? []).map((h) => get(h._source, 'trace.id')).filter(Boolean))];
  }
  if (traceIds.length) {
    const t = await safe('resolve (BFF trace)', () =>
      search(bff, idx.bffTraces, {
        size: 20,
        _source: ['http.request.headers.X-Shopper-Id', 'http.request.headers.X-Rl-Shopper-Id', 'user.id'],
        query: {
          bool: {
            filter: [{ terms: { 'trace.id': traceIds } }],
            should: ['http.request.headers.X-Shopper-Id', 'http.request.headers.X-Rl-Shopper-Id', 'user.id'].map((field) => ({ exists: { field } })),
            minimum_should_match: 1,
          },
        },
      }),
    problems);
    const shoppers = new Set();
    for (const h of t?.hits?.hits ?? []) {
      const s = h._source;
      const shopper = first(get(s, 'http.request.headers.X-Shopper-Id')) ?? first(get(s, 'http.request.headers.X-Rl-Shopper-Id')) ?? get(s, 'user.id');
      if (shopper) shoppers.add(String(shopper));
    }
    if (shoppers.size) {
      out.shopperId = [...shoppers][0];
      out.matched.push({ type: id.type === 'trace' ? 'trace id' : 'BFF error text', value: id.value });
      if (shoppers.size > 1) problems.push(`"${id.value}" matched ${shoppers.size} shoppers (${[...shoppers].slice(0, 5).join(', ')}); investigating the most recent`);
    }
  }
  return out;
};

// ------------------------------------------------------------------ queries

const fetchApi = async (shopper, problems) => {
  const res = await safe('hosting-api logs', () =>
    search(api, idx.apiLogs, {
      size: 10000,
      sort: [{ '@timestamp': 'asc' }],
      _source: ['@timestamp', 'level', 'msg', 'method', 'path', 'status', 'latency_ms', 'request_id', 'trace.id', 'auth_type'],
      query: { bool: { filter: [{ term: { shopper_id: shopper } }, { term: { service: idx.apiService } }, inWindow] } },
    }),
  problems);
  const hits = res?.hits?.hits?.map((h) => h._source) ?? [];
  const requests = [];
  const errors = [];
  for (const s of hits) {
    const traceId = get(s, 'trace.id') ?? null;
    if (s.msg === 'request completed') {
      const route = routeOf(s.path);
      requests.push({ t: s['@timestamp'], method: s.method, path: s.path, route, tool: toolOf(route), status: s.status, latencyMs: s.latency_ms, requestId: s.request_id, traceId });
    } else if (s.level === 'ERROR' || s.level === 'WARN') {
      errors.push({ t: s['@timestamp'], level: s.level, message: s.msg, requestId: s.request_id, traceId, status: s.status ?? null });
    }
  }
  return { requests, errors, truncated: (res?.hits?.total?.value ?? 0) > hits.length };
};

const fetchBff = async (shopper, problems) => {
  const tx = await safe('BFF transactions', () =>
    search(bff, idx.bffTraces, {
      size: 10000,
      sort: [{ '@timestamp': 'asc' }],
      _source: ['@timestamp', 'service.name', 'transaction.name', 'http.response.status_code', 'event.outcome', 'trace.id', 'transaction.duration.us'],
      query: { bool: { filter: [{ term: { 'processor.event': 'transaction' } }, shopperHeaderQuery(shopper), inWindow] } },
    }),
  problems);
  const transactions = (tx?.hits?.hits ?? []).map(({ _source: s }) => ({
    t: s['@timestamp'],
    service: get(s, 'service.name'),
    name: get(s, 'transaction.name'),
    tool: toolOf(get(s, 'transaction.name') ?? ''),
    status: get(s, 'http.response.status_code') ?? null,
    outcome: get(s, 'event.outcome') ?? null,
    traceId: get(s, 'trace.id') ?? null,
    durationMs: ms(get(s, 'transaction.duration.us')),
  }));

  const er = await safe('BFF errors', () =>
    search(bff, idx.bffErrors, {
      size: 2000,
      sort: [{ '@timestamp': 'asc' }],
      _source: ['@timestamp', 'service.name', 'transaction.name', 'error.grouping_name', 'error.exception.message', 'error.exception.type', 'error.log.message', 'trace.id', 'http.response.status_code'],
      query: { bool: { filter: [shopperHeaderQuery(shopper), inWindow] } },
    }),
  problems);
  const errors = (er?.hits?.hits ?? []).map(({ _source: s }) => ({
    t: s['@timestamp'],
    service: get(s, 'service.name'),
    transaction: get(s, 'transaction.name') ?? null,
    message: get(s, 'error.grouping_name') ?? first(get(s, 'error.exception'))?.message ?? get(s, 'error.log.message') ?? '(no message)',
    type: first(get(s, 'error.exception'))?.type ?? null,
    traceId: get(s, 'trace.id') ?? null,
    status: get(s, 'http.response.status_code') ?? null,
  }));
  return { transactions, errors, truncated: (tx?.hits?.total?.value ?? 0) > transactions.length };
};

const fetchDiablo = async (shopper, problems) => {
  const res = await safe('diablo-api logs', () =>
    search(api, idx.diablo, {
      size: 2000,
      sort: [{ '@timestamp': 'asc' }],
      _source: ['@timestamp', '_controller', '_controller_action', 'http.request.method', 'http.response.status', 'url.path', 'trace.id', '_last_exception'],
      query: { bool: { filter: [{ match_phrase: { 'user.name': shopper } }, inWindow] } },
    }),
  problems);
  return (res?.hits?.hits ?? []).map(({ _source: s }) => ({
    t: s['@timestamp'],
    action: `${s._controller ?? '?'}#${s._controller_action ?? '?'}`,
    method: get(s, 'http.request.method') ?? null,
    status: Number(get(s, 'http.response.status')) || null,
    route: routeOf(get(s, 'url.path') ?? ''),
    exception: s._last_exception && s._last_exception !== 'none' ? s._last_exception : null,
    traceId: get(s, 'trace.id') ?? null,
  }));
};

/** The failing span chain inside hosting-api for a handful of failed traces. */
const fetchTraceChains = async (traceIds, problems) => {
  if (!traceIds.length) return {};
  const res = await safe('hosting-api traces', () =>
    search(api, idx.apiTraces, {
      size: 2000,
      sort: [{ '@timestamp': 'asc' }],
      _source: ['@timestamp', 'trace.id', 'processor.event', 'service.name', 'transaction.name', 'span.name', 'event.outcome', 'http.response.status_code', 'span.destination.service.resource', 'destination.address', 'span.duration.us', 'transaction.duration.us', 'error.exception.message', 'error.log.message'],
      query: { terms: { 'trace.id': traceIds } },
    }),
  problems);
  const chains = {};
  for (const { _source: s } of res?.hits?.hits ?? []) {
    const id = get(s, 'trace.id');
    const c = (chains[id] ??= { failedSpans: [], errors: [], transaction: null });
    const event = get(s, 'processor.event');
    const message = first(get(s, 'error.exception'))?.message ?? get(s, 'error.log.message');
    if (message) c.errors.push(message);
    else if (event === 'transaction' && get(s, 'event.outcome') === 'failure') c.transaction = `${get(s, 'transaction.name')} → ${get(s, 'http.response.status_code')}`;
    else if (event === 'span' && get(s, 'event.outcome') === 'failure')
      c.failedSpans.push({ name: get(s, 'span.name'), destination: get(s, 'span.destination.service.resource') ?? null, server: get(s, 'destination.address') ?? null, status: get(s, 'http.response.status_code') ?? null, durationMs: ms(get(s, 'span.duration.us')) });
  }
  for (const c of Object.values(chains)) c.errors = [...new Set(c.errors)];
  return chains;
};

const HOSTAGENT_SPAN = { term: { 'span.destination.service.resource': 'hostagent' } };

/** Which hosting-agent servers this shopper's requests reached, with their status mix. */
const fetchServers = async (traceIds, problems) => {
  if (!traceIds.length) return [];
  const res = await safe('hosting-agent servers', () =>
    search(api, idx.apiTraces, {
      size: 0,
      query: { bool: { filter: [HOSTAGENT_SPAN, { terms: { 'trace.id': traceIds.slice(-4000) } }] } },
      aggs: { servers: { terms: { field: 'destination.address', size: 10 }, aggs: { status: { terms: { field: 'http.response.status_code', size: 10 } }, last: { max: { field: '@timestamp' } } } } },
    }),
  problems);
  return (res?.aggregations?.servers?.buckets ?? []).map((b) => {
    const statuses = Object.fromEntries(b.status.buckets.map((s) => [s.key, s.doc_count]));
    return { server: b.key, calls: b.doc_count, failures: Object.entries(statuses).filter(([k]) => Number(k) >= 500).reduce((n, [, v]) => n + v, 0), throttled: statuses[429] ?? 0, statuses, lastSeen: b.last.value_as_string };
  });
};

/** Server-wide hosting-agent health for everyone, the same signal as the "hostagent 5xx per server" alert. */
const fetchServerHealth = async (server, problems) => {
  const span = new Date(window.to) - new Date(window.from);
  const interval = span > 3 * 86400000 ? '6h' : '1h';
  const res = await safe(`server health ${server}`, () =>
    search(api, idx.apiTraces, {
      size: 0,
      query: { bool: { filter: [HOSTAGENT_SPAN, { term: { 'destination.address': server } }, inWindow] } },
      aggs: {
        overTime: {
          date_histogram: { field: '@timestamp', fixed_interval: interval, min_doc_count: 1 },
          aggs: { failed: { filter: { range: { 'http.response.status_code': { gte: 500 } } } }, throttled: { filter: { term: { 'http.response.status_code': 429 } } } },
        },
        failedOps: { filter: { range: { 'http.response.status_code': { gte: 500 } } }, aggs: { ops: { terms: { field: 'transaction.name', size: 10 } } } },
        okOps: { filter: { range: { 'http.response.status_code': { lt: 400 } } }, aggs: { ops: { terms: { field: 'transaction.name', size: 10 } } } },
      },
    }),
  problems);
  if (!res) return null;
  const a = res.aggregations;
  return {
    server,
    interval,
    buckets: a.overTime.buckets.map((b) => ({ t: b.key_as_string, total: b.doc_count, failed: b.failed.doc_count, throttled: b.throttled.doc_count })),
    failingOperations: a.failedOps.ops.buckets.map((b) => ({ op: b.key, count: b.doc_count })),
    workingOperations: a.okOps.ops.buckets.map((b) => ({ op: b.key, count: b.doc_count })),
  };
};

/** Is the failing endpoint broken for everyone, or just this shopper? */
const fetchBlastRadius = async (route, shopper, problems) => {
  const pattern = route.replace('{account}', '*').replace(/\{domain\}|\{n\}/g, '*');
  const span = new Date(window.to) - new Date(window.from);
  const interval = span > 3 * 86400000 ? '6h' : '1h';
  const res = await safe(`blast radius ${route}`, () =>
    search(api, idx.apiLogs, {
      size: 0,
      query: { bool: { filter: [{ term: { msg: 'request completed' } }, { term: { service: idx.apiService } }, { wildcard: { path: pattern } }, inWindow] } },
      aggs: {
        overTime: {
          date_histogram: { field: '@timestamp', fixed_interval: interval, min_doc_count: 1 },
          aggs: { failed: { filter: { range: { status: { gte: 500 } } } }, shoppers: { cardinality: { field: 'shopper_id' } }, failedShoppers: { filter: { range: { status: { gte: 500 } } }, aggs: { n: { cardinality: { field: 'shopper_id' } } } } },
        },
        failedShoppers: { filter: { range: { status: { gte: 500 } } }, aggs: { ids: { terms: { field: 'shopper_id', size: 20 } } } },
      },
    }),
  problems);
  if (!res) return null;
  const others = (res.aggregations.failedShoppers.ids.buckets ?? []).filter((b) => b.key !== shopper);
  return {
    route,
    interval,
    buckets: res.aggregations.overTime.buckets.map((b) => ({ t: b.key_as_string, total: b.doc_count, failed: b.failed.doc_count, shoppers: b.shoppers.value, failedShoppers: b.failedShoppers.n.value })),
    otherShoppersFailing: others.length,
    otherShoppersFailures: others.reduce((n, b) => n + b.doc_count, 0),
  };
};

// ------------------------------------------------------------------ shaping

const countBy = (xs, key) => xs.reduce((m, x) => ((m[key(x)] = (m[key(x)] ?? 0) + 1), m), {});

const endpointTable = (rows, layer) => {
  const map = new Map();
  for (const r of rows) {
    const k = layer === 'api' ? `${r.method} ${r.route}` : r.name ?? '(unnamed)';
    const e = map.get(k) ?? { layer, endpoint: k, tool: r.tool, total: 0, failures: 0, statuses: {}, lastFailure: null, firstSeen: r.t, lastSeen: r.t };
    e.total += 1;
    e.statuses[r.status ?? 'none'] = (e.statuses[r.status ?? 'none'] ?? 0) + 1;
    if ((r.status ?? 0) >= 500 || r.outcome === 'failure') {
      e.failures += 1;
      e.lastFailure = r.t;
    }
    e.lastSeen = r.t;
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => b.failures - a.failures || b.total - a.total);
};

/** Groups activity into visits separated by 30+ minutes of silence. */
const visitsOf = (events) => {
  const sorted = [...events].sort((a, b) => a.t.localeCompare(b.t));
  const visits = [];
  for (const e of sorted) {
    const last = visits.at(-1);
    if (last && new Date(e.t) - new Date(last.to) <= 30 * 60000) {
      last.to = e.t;
      last.events += 1;
      last.failures += e.failed ? 1 : 0;
      if (e.tool) last.tools.add(e.tool);
    } else visits.push({ from: e.t, to: e.t, events: 1, failures: e.failed ? 1 : 0, tools: new Set(e.tool ? [e.tool] : []) });
  }
  return visits.map((v) => ({ ...v, tools: [...v.tools] }));
};

const dedupeRuns = (items, key) => {
  const out = [];
  for (const it of items) {
    const prev = out.at(-1);
    if (prev && key(prev) === key(it) && new Date(it.t) - new Date(prev.tEnd ?? prev.t) < 5 * 60000) {
      prev.count = (prev.count ?? 1) + 1;
      prev.tEnd = it.t;
    } else out.push({ ...it });
  }
  return out;
};

// ------------------------------------------------------------------ main

const problems = [];

/** With --env auto, resolve in every configured environment and keep the one where the shopper has most activity. */
const pickEnvironment = async () => {
  const candidates = opt('env', 'auto') === 'auto' ? configuredEnvs() : [cfg.envName];
  if (candidates.length <= 1) return resolve(problems);
  let best = null;
  for (const name of candidates) {
    useEnv(name);
    const scratch = [];
    const r = await resolve(scratch);
    if (!r.shopperId) continue;
    const count = await safe(`activity count (${name})`, () =>
      esRequest(api, 'POST', `${idx.apiLogs}/_count?ignore_unavailable=true&allow_no_indices=true`, { query: { bool: { filter: [{ term: { shopper_id: r.shopperId } }, inWindow] } } }),
    scratch);
    const n = count?.count ?? 0;
    if (!best || n > best.n) best = { name, r, n, scratch };
  }
  if (!best) {
    useEnv(candidates[0]);
    return resolve(problems);
  }
  useEnv(best.name);
  problems.push(...best.scratch);
  return best.r;
};

const [resolved, repos] = await Promise.all([pickEnvironment(), repoStatePromise]);
useCatalog();
const caseId = opt('id') ?? newId(resolved.shopperId ?? raw);

let report;
try {
  report = readReport(caseId);
} catch {
  report = {
    id: caseId,
    version: 1,
    createdAt: now.toISOString(),
    status: 'running',
    input: { raw, issue: issue || null },
    subject: {},
    phases: PHASES.map((p) => ({ ...p, status: 'pending', note: null })),
  };
}
const setPhase = (id, status, note) => {
  const p = report.phases.find((x) => x.id === id);
  Object.assign(p, { status, note: note ?? p.note, [status === 'running' ? 'startedAt' : 'finishedAt']: new Date().toISOString() });
  saveReport(report);
};

setPhase('resolve', 'running', 'Matching the identifier to a shopper');

if (!resolved.shopperId) {
  report.subject = { shopperId: null, matched: resolved.matched, window, environment: cfg.environment };
  setPhase(
    'resolve',
    resolved.input.type === 'fullstory-url' ? 'running' : 'failed',
    resolved.input.type === 'fullstory-url' ? 'FullStory link — resolve the shopper through FullStory, then re-run with the shopper ID' : `No shopper found for "${raw}" in the last ${days} days`
  );
  console.log(JSON.stringify({ caseId, shopperId: null, identifier: resolved.input, problems, dashboard: dashboardUrl(caseId) }, null, 2));
  process.exit(resolved.input.type === 'fullstory-url' ? 0 : 1);
}

const shopper = resolved.shopperId;
setPhase('resolve', 'done', `Shopper ${shopper}${resolved.matched[0]?.type !== 'shopper' ? ` (from ${resolved.matched[0]?.type})` : ''}`);
setPhase('bff', 'running', 'Querying BFF traces and UI errors');
setPhase('api', 'running', 'Querying hosting-api, diablo-api and APM traces');

const [apiData, bffData, diablo] = await Promise.all([fetchApi(shopper, problems), fetchBff(shopper, problems), fetchDiablo(shopper, problems)]);

// Join BFF transactions to hosting-api requests through the shared trace.id.
const apiByTrace = new Map();
for (const r of apiData.requests) if (r.traceId) apiByTrace.set(r.traceId, [...(apiByTrace.get(r.traceId) ?? []), r]);
const bffErrorsByTrace = new Map();
for (const e of bffData.errors) if (e.traceId) bffErrorsByTrace.set(e.traceId, [...(bffErrorsByTrace.get(e.traceId) ?? []), e.message]);

const failedApi = apiData.requests.filter((r) => r.status >= 500);
const sampleTraces = [...new Map(failedApi.slice().reverse().map((r) => [`${r.method} ${r.route}`, r.traceId])).values()].filter(Boolean).slice(0, 12);
const chains = await fetchTraceChains(sampleTraces, problems);

const apiErrorsByTrace = new Map();
for (const e of apiData.errors) if (e.traceId) apiErrorsByTrace.set(e.traceId, [...new Set([...(apiErrorsByTrace.get(e.traceId) ?? []), e.message.replace(/request_id=[0-9a-f-]+/, 'request_id=…')])]);

const failureChains = dedupeRuns(
  failedApi.map((r) => {
    const bffTx = bffData.transactions.find((t) => t.traceId && t.traceId === r.traceId && t.service === 'pcx-bff');
    const chain = chains[r.traceId];
    return {
      t: r.t,
      tool: r.tool,
      customerAction: bffTx?.name ?? null,
      bffStatus: bffTx?.status ?? null,
      bffError: bffErrorsByTrace.get(r.traceId)?.[0] ?? null,
      api: `${r.method} ${r.route}`,
      apiPath: r.path,
      apiStatus: r.status,
      apiError: apiErrorsByTrace.get(r.traceId)?.[0] ?? null,
      failedSpans: chain?.failedSpans ?? null,
      traceErrors: chain?.errors ?? null,
      requestId: r.requestId,
      traceId: r.traceId,
    };
  }),
  (c) => `${c.api}|${c.apiPath}|${c.apiStatus}|${c.apiError}`
);

const apiEndpoints = endpointTable(apiData.requests, 'api');
const bffEndpoints = endpointTable(bffData.transactions.filter((t) => t.service === 'pcx-bff'), 'bff');
const topFailing = apiEndpoints.filter((e) => e.failures > 0).slice(0, 3);
const blastRadius = (await Promise.all(topFailing.map((e) => fetchBlastRadius(e.endpoint.split(' ')[1], shopper, problems)))).filter(Boolean);

const servers = await fetchServers([...new Set(apiData.requests.map((r) => r.traceId).filter(Boolean))], problems);
const serverHealth = (await Promise.all(servers.filter((s) => s.failures || s.throttled).slice(0, 2).map((s) => fetchServerHealth(s.server, problems)))).filter(Boolean);

const accounts = Object.entries(countBy(apiData.requests.flatMap((r) => r.path?.match(UUID_RE) ?? []), (x) => x))
  .sort((a, b) => b[1] - a[1])
  .map(([id, requests]) => ({ id, requests }));

const activity = [
  ...apiData.requests.map((r) => ({ t: r.t, tool: r.tool, failed: r.status >= 500 })),
  ...bffData.transactions.filter((t) => t.service === 'pcx-bff').map((t) => ({ t: t.t, tool: t.tool, failed: (t.status ?? 0) >= 500 })),
];
const visits = visitsOf(activity);

const writes = dedupeRuns(
  apiData.requests.filter((r) => r.method !== 'GET').map((r) => ({ t: r.t, source: 'api', tool: r.tool, title: `${r.method} ${r.route}`, detail: r.path, status: r.status, traceId: r.traceId, requestId: r.requestId })),
  (w) => `${w.title}|${w.detail}|${w.status}`
);

// ------------------------------------------------------- evidence queries
// One group per failing operation, each with ES|QL queries that return exactly the failing rows in every layer.
// Every query is run once (read-only) so only queries that really return those rows reach the dashboard.

const esqlStr = (v) => JSON.stringify(String(v));
const stripIds = (m) => (m ? String(m).replace(/request_id=[0-9a-f-]+/g, 'request_id=…') : null);
const mostCommon = (xs) => Object.entries(countBy(xs.filter(Boolean), (x) => x)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
const inList = (ids) => `(${ids.map(esqlStr).join(', ')})`;

/** BFF documents carry the shopper in X-Rl-Shopper-Id on most routes and X-Shopper-Id on a few; use whichever matches more. */
const bffShopperField = await (async () => {
  const fields = ['http.request.headers.X-Rl-Shopper-Id', 'http.request.headers.X-Shopper-Id'];
  const counts = await Promise.all(
    fields.map((f) => safe(`BFF ${f} count`, () => esRequest(bff, 'POST', `${idx.bffTraces}/_count?ignore_unavailable=true&allow_no_indices=true`, { query: { bool: { filter: [{ term: { [f]: shopper } }, inWindow] } } }), problems))
  );
  const n = counts.map((c) => c?.count ?? 0);
  return fields[n[1] > n[0] ? 1 : 0];
})();
const bffShopper = `\`${bffShopperField}\` == ${esqlStr(shopper)}`;

const queries = [];
const addQuery = (q) => {
  const id = `q${queries.length + 1}`;
  queries.push({ id, ...q, esql: `FROM ${q.index} | WHERE ${q.where.join(' AND ')} | KEEP ${q.keep.join(', ')} | SORT @timestamp DESC` });
  return id;
};

const apiGroups = [...failedApi.reduce((m, r) => m.set(`${r.method} ${r.route}`, [...(m.get(`${r.method} ${r.route}`) ?? []), r]), new Map())]
  .sort((a, b) => b[1].length - a[1].length)
  .slice(0, 4);

const failures = apiGroups.map(([key, rows]) => {
  const [method, route] = [rows[0].method, rows[0].route];
  const traces = [...new Set(rows.map((r) => r.traceId).filter(Boolean))].slice(-20);
  const chainsOf = failureChains.filter((c) => c.api === key);
  const action = mostCommon(chainsOf.map((c) => c.customerAction));
  const bffFailing = bffData.transactions.filter((t) => t.service === 'pcx-bff' && t.name === action && (t.status ?? 0) >= 500);
  const span = chainsOf.flatMap((c) => c.failedSpans ?? []).find((s) => s.destination === 'hostagent' || /^GET hostagent|hostagent$/i.test(s.name ?? ''));
  const statuses = [...new Set(rows.map((r) => r.status))].sort();
  const q = [
    addQuery({
      layer: 'api', cluster: 'api', label: `hosting-api requests → ${statuses.join(', ')}`, index: idx.apiLogs,
      where: [`service == ${esqlStr(idx.apiService)}`, `shopper_id == ${esqlStr(shopper)}`, 'msg == "request completed"', `method == ${esqlStr(method)}`, `path LIKE ${esqlStr(route.replace(/\{[^}]+\}/g, '*'))}`, `status IN (${statuses.join(', ')})`],
      keep: ['@timestamp', 'method', 'path', 'status', 'latency_ms', 'request_id', 'trace.id'],
    }),
    traces.length &&
      addQuery({
        layer: 'api', cluster: 'api', label: 'hosting-api error lines for those requests', index: idx.apiLogs,
        where: [`trace.id IN ${inList(traces)}`, 'level IN ("ERROR", "WARN")'],
        keep: ['@timestamp', 'level', 'msg', 'path', 'request_id', 'trace.id'],
      }),
    traces.length &&
      addQuery({
        layer: 'agent', cluster: 'api', label: 'failed spans down to hosting-agent', index: 'traces-apm-*',
        where: [`trace.id IN ${inList(traces)}`, 'processor.event == "span"', 'event.outcome == "failure"'],
        keep: ['@timestamp', 'span.name', 'destination.address', 'http.response.status_code', 'trace.id'],
      }),
    action &&
      addQuery({
        layer: 'bff', cluster: 'bff', label: `BFF requests → ${[...new Set(bffFailing.map((t) => t.status))].sort().join(', ') || 'same traces'}`, index: idx.bffTraces,
        where: bffFailing.length
          ? ['processor.event == "transaction"', 'service.name == "pcx-bff"', bffShopper, `transaction.name == ${esqlStr(action)}`, `http.response.status_code IN (${[...new Set(bffFailing.map((t) => t.status))].sort().join(', ')})`]
          : ['processor.event == "transaction"', 'service.name == "pcx-bff"', `trace.id IN ${inList(traces)}`],
        keep: ['@timestamp', 'transaction.name', 'http.response.status_code', 'transaction.duration.us', 'trace.id'],
      }),
    action &&
      addQuery({
        layer: 'bff', cluster: 'bff', label: 'BFF errors on that route', index: idx.bffErrors,
        where: [bffShopper, `transaction.name == ${esqlStr(action)}`],
        keep: ['@timestamp', 'error.grouping_name', 'error.exception.type', 'http.response.status_code', 'trace.id'],
      }),
  ].filter(Boolean);
  return {
    layer: 'api',
    operation: key,
    tool: rows[0].tool,
    statuses: countBy(rows, (r) => r.status),
    count: rows.length,
    first: rows[0].t,
    last: rows.at(-1).t,
    apiError: stripIds(mostCommon(rows.map((r) => apiErrorsByTrace.get(r.traceId)?.[0]))),
    bff: action ? { action, status: mostCommon(chainsOf.map((c) => c.bffStatus)), error: mostCommon(chainsOf.map((c) => c.bffError)) } : null,
    agent: span ? { span: span.name, server: span.server, status: span.status, error: stripIds(chainsOf.find((c) => c.traceErrors?.length)?.traceErrors?.[0]) } : null,
    traceId: traces.at(-1) ?? null,
    requestId: rows.at(-1).requestId ?? null,
    queries: q,
  };
});

// BFF failures with no hosting-api leg (the BFF or its other upstreams failed on its own).
const passedThrough = new Set(failures.map((f) => f.bff?.action).filter(Boolean));
for (const e of bffEndpoints.filter((x) => x.failures && !passedThrough.has(x.endpoint)).slice(0, 2)) {
  const failing = bffData.transactions.filter((t) => t.service === 'pcx-bff' && t.name === e.endpoint && (t.status ?? 0) >= 500);
  if (!failing.length) continue;
  const statuses = [...new Set(failing.map((t) => t.status))].sort();
  failures.push({
    layer: 'bff',
    operation: e.endpoint,
    tool: e.tool,
    statuses: countBy(failing, (t) => t.status),
    count: failing.length,
    first: failing[0].t,
    last: failing.at(-1).t,
    apiError: null,
    bff: { action: e.endpoint, status: statuses[0], error: mostCommon(bffData.errors.filter((x) => x.transaction === e.endpoint).map((x) => x.message)) },
    agent: null,
    traceId: failing.at(-1).traceId ?? null,
    requestId: null,
    queries: [
      addQuery({
        layer: 'bff', cluster: 'bff', label: `BFF requests → ${statuses.join(', ')}`, index: idx.bffTraces,
        where: ['processor.event == "transaction"', 'service.name == "pcx-bff"', bffShopper, `transaction.name == ${esqlStr(e.endpoint)}`, `http.response.status_code IN (${statuses.join(', ')})`],
        keep: ['@timestamp', 'transaction.name', 'http.response.status_code', 'transaction.duration.us', 'trace.id'],
      }),
      addQuery({
        layer: 'bff', cluster: 'bff', label: 'BFF errors on that route', index: idx.bffErrors,
        where: [bffShopper, `transaction.name == ${esqlStr(e.endpoint)}`],
        keep: ['@timestamp', 'error.grouping_name', 'error.exception.type', 'http.response.status_code', 'trace.id'],
      }),
    ],
  });
}

const timeFilter = `@timestamp >= ${esqlStr(window.from)} AND @timestamp <= ${esqlStr(window.to)}`;
await Promise.all(
  queries.map(async (q) => {
    const res = await safe(`query ${q.id}`, () =>
      esRequest(q.cluster === 'bff' ? bff : api, 'POST', '_query', { query: `FROM ${q.index} | WHERE ${[...q.where, timeFilter].join(' AND ')} | STATS hits = COUNT(*), first_seen = MIN(@timestamp), last_seen = MAX(@timestamp)` }),
    problems);
    if (res?.error) problems.push(`query ${q.id} (${q.label}): ${res.error.reason ?? res.error.type}`.slice(0, 200));
    const [hits, firstSeen, lastSeen] = res?.values?.[0] ?? [0, null, null];
    Object.assign(q, { hits: hits ?? 0, firstSeen, lastSeen });
    if (!hits) return;
    const rows = await safe(`rows ${q.id}`, () =>
      esRequest(q.cluster === 'bff' ? bff : api, 'POST', '_query', { query: `FROM ${q.index} | WHERE ${[...q.where, timeFilter].join(' AND ')} | KEEP ${q.keep.join(', ')} | SORT @timestamp DESC | LIMIT 25` }),
    problems);
    if (rows?.columns) q.rows = rows.values.map((v) => Object.fromEntries(rows.columns.map((c, i) => [c.name, v[i]])));
  })
);
const pad = 15 * 60000;
for (const q of queries) {
  const from = q.firstSeen ? new Date(new Date(q.firstSeen).getTime() - pad).toISOString() : window.from;
  const to = q.lastSeen ? new Date(new Date(q.lastSeen).getTime() + pad).toISOString() : window.to;
  q.url = discover(q.cluster === 'bff' ? bff : api, q.esql, from, to);
}
const verifiedQueries = queries.filter((q) => q.hits > 0);
for (const f of failures) f.queries = f.queries.filter((id) => verifiedQueries.some((q) => q.id === id));

// ------------------------------------------------------------ code check
// Whether the code agent has to read main, and where it should start. Logs alone settle cPanel's own errors and
// server-wide outages; anything that depends on what the code does (501s, 500s, BFF-only failures, unexplained
// agent errors, UI-only reports) needs the code on main.

const CPANEL_REASON = /quota|does ?n[o']t exist|already exists|suspend|reserved|not allowed|exceed|limit reached|permission denied|invalid (name|user|domain|password)/i;
const healthOf = (server) => {
  const h = serverHealth.find((x) => x.server === server);
  if (!h) return null;
  const failed = h.buckets.reduce((n, b) => n + b.failed, 0);
  const total = h.buckets.reduce((n, b) => n + b.total, 0);
  return { failed, total };
};

function judge(f) {
  const err = [f.apiError, f.agent?.error, f.bff?.error].filter(Boolean).join(' ');
  const statuses = Object.keys(f.statuses).map(Number);
  if (statuses.includes(501) || /not.?implemented/i.test(err)) return { needed: true, why: '501 not_implemented: is it implemented on main?' };
  if (f.layer === 'bff') return { needed: true, why: 'the BFF failed without a hosting-api failure: BFF code or another upstream' };
  const h = f.agent?.server && healthOf(f.agent.server);
  if (h && h.total >= 20 && h.failed / h.total >= 0.5) return { needed: false, why: `server-wide: ${h.failed}/${h.total} calls failed on ${f.agent.server} for all customers` };
  const reason = err.match(CPANEL_REASON)?.[0];
  if (reason) return { needed: false, why: `cPanel gave a clear reason ("${reason}")` };
  if (statuses.includes(500)) return { needed: true, why: '500 from hosting-api: an internal error in the code' };
  if (f.agent) return { needed: true, why: `${statuses.join('/')} from hosting-agent with no clear cPanel reason: check how main maps it` };
  return { needed: true, why: 'failure the logs alone don\'t explain' };
}

const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A git grep -E pattern matching a route's registration in hosting-api (":identifier") and hosting-agent ("{account}"). */
const routePattern = (route) =>
  `[" ](/v1)?${route
    .replace(/^\/v1/, '')
    .split('/')
    .map((s) => (/^\{.*\}$/.test(s) ? '(:[A-Za-z_]+|\\{[A-Za-z_]+\\})' : reEscape(s)))
    .join('/')}"`;
const errText = (m) => (m ? String(m).replace(/\s*\(code=.*$/, '').replace(/request_id=\S+/g, '').trim() : null);

function leadsFor(f) {
  const out = [];
  const add = (hits, why, n = 2) => out.push(...hits.slice(0, n).map((h) => ({ ...h, why })));
  const route = f.operation.split(' ')[1];
  if (f.layer === 'api') {
    for (const repo of [REPOS.api, REPOS.agent]) add(grepMain(repo, routePattern(route), [], { regex: true }), `route ${f.operation}`, 1);
    const code = [f.apiError, f.agent?.error].join(' ').match(/code=([a-z_]+)/)?.[1];
    for (const text of [...new Set([errText(f.agent?.error), errText(f.apiError)].filter((x) => x && x.length > 8))])
      for (const repo of [REPOS.agent, REPOS.api]) add(grepMain(repo, text, ['*.go']), `error text "${text}"`, 1);
    if (code) for (const repo of [REPOS.agent, REPOS.api]) add(grepMain(repo, `"${code}"`, ['*.go']), `error code ${code}`, 1);
  }
  if (f.bff?.error) add(grepMain(REPOS.bff, errText(f.bff.error), ['apps/bff/src']), `BFF error "${errText(f.bff.error)}"`);
  if (f.bff?.action) {
    const segs = f.bff.action.split(' ').pop().replace(/^\/api\//, '').split('/');
    const firstParam = segs.findIndex((s) => s.startsWith(':'));
    const prefix = segs.slice(0, firstParam < 0 ? segs.length : firstParam).join('/');
    const tail = segs.slice(segs.findLastIndex((s) => s.startsWith(':')) + 1);
    const files = filesMain(REPOS.bff, `apps/bff/src/controllers/${prefix}/`).filter((p) => !/test|spec/.test(p));
    const file = files.find((p) => path.basename(p).startsWith(tail.join('-'))) ?? files.find((p) => tail[0] && path.basename(p).startsWith(tail[0]));
    if (file) out.push({ repo: REPOS.bff, ref: 'origin/main', path: file, line: 1, text: 'controller', why: `BFF route ${f.bff.action}` });
  }
  const seen = new Set();
  return out.filter((l) => !seen.has(`${l.repo}:${l.path}:${l.line}`) && seen.add(`${l.repo}:${l.path}:${l.line}`));
}

const codeCheck = (() => {
  if (!failures.length)
    return issue
      ? { needed: true, reason: `no 5xx in the logs, but the customer reports "${issue}": the cause may be in the UI`, groups: [], leads: [] }
      : { needed: false, reason: 'no failures in the window', groups: [], leads: [] };
  const groups = failures.slice(0, 4).map((f) => ({ operation: f.operation, ...judge(f) }));
  const top = groups.slice(0, 2).filter((g) => g.needed);
  const leads = failures
    .slice(0, 2)
    .filter((_, i) => groups[i].needed)
    .flatMap(leadsFor)
    .slice(0, 10);
  return { needed: top.length > 0, reason: (top[0] ?? groups[0]).why, groups, leads };
})();

const facts = {
  caseId,
  generatedAt: new Date().toISOString(),
  shopperId: shopper,
  identifier: resolved,
  issue: issue || null,
  window,
  environment: cfg.environment,
  accounts,
  totals: {
    apiRequests: apiData.requests.length,
    apiFailures: failedApi.length,
    apiErrorLines: apiData.errors.length,
    bffTransactions: bffData.transactions.length,
    bffFailures: bffData.transactions.filter((t) => (t.status ?? 0) >= 500).length,
    bffErrors: bffData.errors.length,
    diabloRequests: diablo.length,
  },
  truncated: { api: apiData.truncated, bff: bffData.truncated },
  visits,
  endpoints: { api: apiEndpoints, bff: bffEndpoints.slice(0, 40) },
  bffErrorGroups: Object.entries(countBy(bffData.errors, (e) => `${e.message} @ ${e.transaction ?? '?'}`))
    .sort((a, b) => b[1] - a[1])
    .map(([k, count]) => {
      const [message, transaction] = k.split(' @ ');
      const ts = bffData.errors.filter((e) => e.message === message && (e.transaction ?? '?') === transaction).map((e) => e.t);
      return { message, transaction, count, first: ts[0], last: ts.at(-1) };
    }),
  apiErrorGroups: Object.entries(countBy(apiData.errors, (e) => e.message.replace(/request_id=[0-9a-f-]+/, 'request_id=…')))
    .sort((a, b) => b[1] - a[1])
    .map(([message, count]) => ({ message, count })),
  repos,
  failures,
  queries: verifiedQueries.map(({ where, keep, url, rows, ...q }) => q),
  failureChains,
  writes,
  diablo: dedupeRuns(
    diablo.filter((d) => !/ActionCenterComponentsController/.test(d.action) && (d.method !== 'GET' || d.status >= 400 || d.exception)),
    (d) => `${d.action}|${d.status}`
  ).slice(-60),
  blastRadius,
  traceChains: chains,
  servers,
  serverHealth,
  codeCheck,
  widgets: widgetContext(),
  fullstoryHints: fullstoryHints(),
  problems,
};

/** Catalog entries (code locations) and recent commits for the widgets this shopper used, failing ones first. */
function widgetContext() {
  if (!catalog) return [];
  const failing = new Set([...apiEndpoints, ...bffEndpoints].filter((e) => e.failures > 0).map((e) => e.tool));
  const used = new Set(activity.map((a) => a.tool));
  return catalog.widgets
    .filter((w) => used.has(w.eid))
    .sort((a, b) => Number(failing.has(b.eid)) - Number(failing.has(a.eid)))
    .map((w) => ({ ...w, failing: failing.has(w.eid), recentChanges: failing.has(w.eid) ? recentChanges(w) : [] }));
}

function fullstoryHints() {
  const toolPath = Object.fromEntries((catalog?.widgets ?? []).filter((w) => w.toolPath).map((w) => [w.eid, w.toolPath]));
  const usedTools = [...new Set(activity.map((a) => a.tool).filter((t) => toolPath[t]))];
  return {
    userUid: shopper,
    accountGuids: accounts.map((a) => a.id),
    urlPatterns: accounts.flatMap((a) => [
      `/webhosting/cpanel/account/${a.id}/tools/`,
      ...usedTools.map((t) => `/webhosting/cpanel/account/${a.id}/tools/${toolPath[t]}`),
    ]),
    failureWindows: visits.filter((v) => v.failures > 0).map((v) => ({ from: v.from, to: v.to, failures: v.failures, tools: v.tools })),
    sampleTraceIds: [...new Set(failureChains.map((c) => c.traceId).filter(Boolean))].slice(-5).reverse(),
  };
}

const dir = caseDir(caseId);
writeJson(path.join(dir, 'facts.json'), facts);
writeJson(path.join(dir, 'raw', 'api-requests.json'), apiData.requests);
writeJson(path.join(dir, 'raw', 'api-errors.json'), apiData.errors);
writeJson(path.join(dir, 'raw', 'bff-transactions.json'), bffData.transactions);
writeJson(path.join(dir, 'raw', 'bff-errors.json'), bffData.errors);
writeJson(path.join(dir, 'raw', 'diablo.json'), diablo);

/** A Kibana Discover link that opens an ES|QL query over a time range. */
function discover(cluster, esql, from = window.from, to = window.to) {
  const rison = (x) => x.replace(/!/g, '!!').replace(/'/g, "!'");
  const g = `(time:(from:'${from}',to:'${to}'))`;
  const a = `(dataSource:(type:esql),query:(esql:'${rison(esql)}'))`;
  return `${kibanaBase(cluster)}/app/discover#/?_g=${encodeURIComponent(g)}&_a=${encodeURIComponent(a)}`;
}
const kql = (cluster, index, where) => discover(cluster, `FROM ${index} | WHERE ${where} | SORT @timestamp DESC`);

// Deterministic parts of the report; the agents add the verdict, findings and FullStory lane.

report.subject = {
  shopperId: shopper,
  matched: resolved.matched,
  accounts,
  window,
  environment: cfg.environment,
  tools: [...new Set(activity.map((a) => a.tool).filter(Boolean))],
};
report.kpis = {
  apiRequests: facts.totals.apiRequests,
  apiFailures: facts.totals.apiFailures,
  bffRequests: bffEndpoints.reduce((n, e) => n + e.total, 0),
  bffFailures: bffEndpoints.reduce((n, e) => n + e.failures, 0),
  failingEndpoints: apiEndpoints.filter((e) => e.failures > 0).length + bffEndpoints.filter((e) => e.failures > 0).length,
  visits: visits.length,
  otherShoppersAffected: Math.max(0, ...blastRadius.map((b) => b.otherShoppersFailing)),
};
report.visits = visits;
report.endpoints = [...apiEndpoints, ...bffEndpoints.slice(0, 25)];
report.blastRadius = blastRadius;
report.failureChains = failureChains.slice(-40);
report.servers = servers;
report.serverHealth = serverHealth;
report.recentChanges = facts.widgets.filter((w) => w.failing).flatMap((w) => w.recentChanges.map((c) => ({ ...c, widget: w.label || w.eid }))).slice(0, 20);
report.codeMap = facts.widgets.filter((w) => w.failing).map((w) => ({ widget: w.label || w.eid, uiApp: w.uiApp, bff: [...w.bffRouters, ...w.bffServices], api: w.apiPackages.map((p) => `hosting-api/${p}`) }));
report.lanes = {
  api: apiData.requests.map((r) => ({ t: r.t, status: r.status, label: `${r.method} ${r.route}`, tool: r.tool, traceId: r.traceId })),
  bff: bffData.transactions.filter((t) => t.service === 'pcx-bff').map((t) => ({ t: t.t, status: t.status, label: t.name, tool: t.tool, traceId: t.traceId })),
  fullstory: report.lanes?.fullstory ?? [],
};
report.timeline = [
  ...visits.map((v) => ({ t: v.from, source: 'activity', severity: v.failures ? 'warning' : 'info', title: `Visit started — ${v.tools.join(', ') || 'dashboard'}`, detail: `${v.events} requests until ${v.to.slice(11, 16)} UTC, ${v.failures} failed` })),
  ...writes.map((w) => ({ t: w.t, source: 'api', severity: w.status >= 500 ? 'error' : w.status >= 400 ? 'warning' : 'info', title: `${w.title} → ${w.status}${w.count > 1 ? ` ×${w.count}` : ''}`, detail: w.detail, traceId: w.traceId })),
  ...failureChains
    .filter((c) => !c.api.startsWith('PATCH') && !c.api.startsWith('POST'))
    .map((c) => ({ t: c.t, source: 'api', severity: 'error', title: `${c.api} → ${c.apiStatus}${c.count > 1 ? ` ×${c.count}` : ''}`, detail: c.apiError ?? c.traceErrors?.[0] ?? '', traceId: c.traceId })),
  ...facts.diablo.map((d) => ({ t: d.t, source: 'diablo', severity: d.status >= 400 ? 'warning' : 'info', title: `${d.action} → ${d.status}`, detail: d.route })),
  ...(report.timeline ?? []).filter((e) => e.source === 'fullstory' || e.source === 'analysis'),
].sort((a, b) => a.t.localeCompare(b.t));
const apiAll = `service == ${esqlStr(idx.apiService)} AND shopper_id == ${esqlStr(shopper)} AND msg == "request completed"`;
const bffAll = `processor.event == "transaction" AND service.name == "pcx-bff" AND ${bffShopper}`;
report.links = [
  { label: 'All hosting-api requests for this shopper', url: kql(api, idx.apiLogs, apiAll) },
  { label: 'All BFF requests for this shopper', url: kql(bff, idx.bffTraces, bffAll) },
  ...sampleTraces.slice(0, 5).map((t) => ({ label: `APM trace ${t.slice(0, 8)}…`, url: `${kibanaBase(api)}/app/apm/link-to/trace/${t}` })),
];
report.failures = failures;
report.queries = verifiedQueries.map(({ where, keep, ...q }) => q);
report.codeCheck = codeCheck;
report.repos = repos.filter((r) => r.present).map(({ repo, github, main, branch }) => ({ repo, github, main, branch }));
const range = `rangeFrom=${encodeURIComponent(window.from)}&rangeTo=${encodeURIComponent(window.to)}`;
const latestFailingTrace = failedApi.at(-1)?.traceId ?? null;
const primaryServer = servers.slice().sort((a, b) => b.failures - a.failures || b.calls - a.calls)[0]?.server ?? null;
report.quickLinks = {
  apiLogs: kql(api, idx.apiLogs, `${apiAll} AND status >= 500`),
  apiErrors: kql(api, idx.apiLogs, `service == ${esqlStr(idx.apiService)} AND shopper_id == ${esqlStr(shopper)} AND level == "ERROR"`),
  bffLogs: kql(bff, idx.bffTraces, `${bffAll} AND http.response.status_code >= 500`),
  bffErrors: kql(bff, idx.bffErrors, bffShopper),
  apmTrace: latestFailingTrace ? `${kibanaBase(api)}/app/apm/link-to/trace/${latestFailingTrace}` : null,
  apmService: `${kibanaBase(api)}/app/apm/services/hosting-api/overview?${range}&environment=ENVIRONMENT_ALL`,
  server: primaryServer ? kql(api, 'traces-apm-*', `destination.address == ${esqlStr(primaryServer)} AND event.outcome == "failure"`) : null,
  agentHealth: grafanaWindow(cfg.links.agentHealth, failedApi[0]?.t, failedApi.at(-1)?.t),
  entitlements: cfg.links.entitlements,
  impersonate: cfg.links.impersonate,
};
report.server = primaryServer ? serverInfo(primaryServer, servers.find((s) => s.server === primaryServer)) : null;
report.problems = problems;
setPhase('bff', 'running', `${facts.totals.bffTransactions} transactions, ${facts.totals.bffErrors} errors — agent analysing`);
setPhase('api', 'running', `${facts.totals.apiRequests} requests, ${facts.totals.apiFailures} failed — agent analysing`);
setPhase('fullstory', 'running', 'Agent reviewing sessions');
setPhase('code', codeCheck.needed ? 'running' : 'skipped', codeCheck.needed ? `Agent reading main: ${codeCheck.reason}` : `Not needed: ${codeCheck.reason}`);
if (args.includes('--open')) await openDashboard(caseId);

/** Points a Grafana dashboard URL at the failure window, padded by 30 minutes. */
function grafanaWindow(url, first, last) {
  if (!first) return url;
  const pad = 30 * 60000;
  return url
    .replace(/([?&])from=[^&]*/, `$1from=${new Date(first).getTime() - pad}`)
    .replace(/([?&])to=[^&]*/, `$1to=${new Date(last ?? first).getTime() + pad}`)
    .replace(/&refresh=[^&]*/, '');
}

/** Details derivable from a cPanel hostname like p3plzcpnl504567.prod.phx3.secureserver.net. */
function serverInfo(host, stats) {
  const [short, ...rest] = host.split('.');
  const dc = rest.slice(0, -2).find((l) => /^[a-z]+\d+$/.test(l))?.toUpperCase() ?? null;
  return {
    host,
    short,
    datacenter: dc,
    environment: /test-secureserver|\.test\./.test(host) ? 'test' : /\.prod\./.test(host) ? 'prod' : null,
    calls: stats?.calls ?? null,
    failures: stats?.failures ?? null,
    throttled: stats?.throttled ?? null,
    statuses: stats?.statuses ?? {},
    lastSeen: stats?.lastSeen ?? null,
    agentLog: '/var/log/hosting-agent/hosting-agent.log',
  };
}

writeFileSync(path.join(dir, 'digest.md'), digest());

/** Everything an agent needs to start, in about 100 lines; facts.json and raw/ are only for details. */
function digest() {
  const t = (x) => (x ? `${x.slice(5, 10)} ${x.slice(11, 16)}` : '?');
  const st = (o) => Object.entries(o).map(([k, n]) => `${n}×${k}`).join(' ');
  const L = [];
  L.push(`# Case ${caseId}`, '');
  L.push(`Shopper ${shopper} · ${cfg.environment} · ${window.from.slice(0, 16)} → ${window.to.slice(0, 16)} UTC${issue ? ` · issue: "${issue}"` : ''}`);
  L.push(`Accounts: ${accounts.map((a) => a.id).join(', ') || 'none'}`);
  const tt = facts.totals;
  L.push(`hosting-api ${tt.apiRequests} requests, ${tt.apiFailures} 5xx · BFF ${tt.bffTransactions} transactions, ${tt.bffFailures} 5xx, ${tt.bffErrors} errors · diablo ${tt.diabloRequests}`, '');
  L.push('## Failures (each with verified Kibana queries)', '');
  if (!failures.length) L.push('No 5xx for this shopper in the window.', '');
  failures.forEach((f, i) => {
    L.push(`### F${i + 1} ${f.operation} → ${st(f.statuses)} (${t(f.first)}–${t(f.last)} UTC)`);
    if (f.bff) L.push(`- BFF: ${f.bff.action} → ${f.bff.status ?? '?'}${f.bff.error ? ` · "${f.bff.error}"` : ''}`);
    if (f.apiError) L.push(`- hosting-api error: ${f.apiError}`);
    if (f.agent) L.push(`- hosting-agent: ${f.agent.span} → ${f.agent.status ?? '?'} on ${f.agent.server ?? '?'}${f.agent.error ? ` · ${f.agent.error}` : ''}`);
    L.push(`- latest trace ${f.traceId ?? '-'} · request_id ${f.requestId ?? '-'}`);
    for (const id of f.queries) {
      const q = verifiedQueries.find((x) => x.id === id);
      L.push(`- ${q.id} [${q.layer}] ${q.label}: ${q.hits} hits`);
    }
    L.push('');
  });
  const noisy = facts.bffErrorGroups.slice(0, 8);
  if (noisy.length) L.push('## BFF error groups (top 8)', '', ...noisy.map((g) => `- ${g.count}× "${g.message}" @ ${g.transaction} (${t(g.first)}–${t(g.last)})`), '');
  if (facts.apiErrorGroups.length) L.push('## hosting-api error groups', '', ...facts.apiErrorGroups.slice(0, 8).map((g) => `- ${g.count}× ${g.message}`), '');
  if (servers.length) {
    L.push('## hosting-agent servers', '', ...servers.slice(0, 4).map((s) => `- ${s.server}: ${s.calls} calls, ${s.failures} failed, ${s.throttled} throttled (${st(s.statuses ?? {})})`));
    for (const h of serverHealth) {
      const failed = h.buckets.reduce((n, b) => n + b.failed, 0);
      const total = h.buckets.reduce((n, b) => n + b.total, 0);
      L.push(`- ${h.server}, all customers: ${failed}/${total} failed · failing ops ${h.failingOperations.map((o) => `${o.op} ${o.count}`).join(', ') || 'none'} · working ops ${h.workingOperations.slice(0, 5).map((o) => o.op).join(', ') || 'none'}`);
    }
    L.push('');
  }
  if (blastRadius.length) L.push('## Blast radius', '', ...blastRadius.map((b) => `- ${b.route}: ${b.otherShoppersFailing} other shoppers failing (${b.otherShoppersFailures} failures)`), '');
  const failedVisits = visits.filter((v) => v.failures);
  if (failedVisits.length) L.push('## Visits with failures', '', ...failedVisits.slice(-6).map((v) => `- ${t(v.from)}–${t(v.to)}: ${v.events} requests, ${v.failures} failed · ${v.tools.join(', ')}`), '');
  const failing = facts.widgets.filter((w) => w.failing);
  if (failing.length) {
    L.push('## Code (catalog, failing widgets)', '');
    for (const w of failing) {
      L.push(`- ${w.label || w.eid}: ui ${w.uiApp ?? '-'} · bff ${[...w.bffRouters, ...w.bffServices].join(', ') || '-'} · api ${w.apiPackages.map((p) => `hosting-api/${p}`).join(', ') || '-'}`);
      for (const c of w.recentChanges.slice(0, 4)) L.push(`  - ${c.repo} ${c.sha} ${c.date.slice(0, 10)} ${c.author}: ${c.subject}`);
    }
    L.push('');
  }
  L.push(`## Code check: ${codeCheck.needed ? 'needed' : 'not needed'}`, '', `- ${codeCheck.reason}`);
  for (const g of codeCheck.groups.slice(1)) L.push(`- ${g.operation}: ${g.needed ? 'needs code' : 'logs suffice'} (${g.why})`);
  if (codeCheck.leads.length) L.push('', 'Leads on main (start here):', ...codeCheck.leads.map((l) => `- ${l.repo}@main ${l.path}:${l.line} — ${l.why}: \`${l.text.slice(0, 120)}\``));
  L.push('');
  L.push('## Repos (verify code on main; local clones may be on other branches)', '');
  for (const r of repos.filter((x) => x.present)) {
    const local = r.branch === 'main' && !r.ahead ? 'local = main' : `local is on \`${r.branch}\` (${r.ahead} ahead, ${r.behind} behind main): don't trust local files`;
    L.push(`- ${r.repo} → GitHub \`${r.github}\` main@${r.main ?? '?'}${r.fetched ? '' : ' (fetch failed; main may be stale)'} · ${local}`);
  }
  L.push('');
  L.push('## FullStory', '', `- account GUIDs: ${facts.fullstoryHints.accountGuids.join(', ') || 'none'}`, `- failure windows: ${facts.fullstoryHints.failureWindows.map((w) => `${t(w.from)}–${t(w.to)}`).join(', ') || 'none'}`, '');
  if (problems.length) L.push('## Data problems', '', ...problems.map((p) => `- ${p}`), '');
  return L.join('\n');
}

console.log(
  JSON.stringify(
    {
      caseId,
      shopperId: shopper,
      identifier: resolved.input,
      window,
      totals: facts.totals,
      failures: failures.map((f) => `${f.operation} ${Object.entries(f.statuses).map(([k, n]) => `${n}×${k}`).join(' ')}`),
      verifiedQueries: verifiedQueries.length,
      codeCheck: { needed: codeCheck.needed, reason: codeCheck.reason, leads: codeCheck.leads.length },
      otherShoppersAffected: report.kpis.otherShoppersAffected,
      problems,
      caseDir: dir,
      digest: path.join(dir, 'digest.md'),
      factsFile: path.join(dir, 'facts.json'),
      rawDir: path.join(dir, 'raw'),
      dashboard: dashboardUrl(caseId),
    },
    null,
    2
  )
);
