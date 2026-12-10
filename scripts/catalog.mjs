#!/usr/bin/env node
// Derives the widget catalog from the repos in HOSTING_WORKSPACE, so new widgets need no skill edits:
//   tools page entry (hcx-micro-cpanel) → shell component → @partners library → hosting-experience-ui app
//   → BFF prefix (/api/hosting/<prefix>) → BFF service → hosting-api resource (/v1/accounts/{id}/<res>)
//   → hosting-api handler group → Go package.
// Cached in .cache/catalog.json and rebuilt whenever a scanned repo's HEAD moves.
//
//   node scripts/catalog.mjs            print a summary (rebuilds if stale)
//   node scripts/catalog.mjs --force    rebuild now
//   node scripts/catalog.mjs --json     print the catalog JSON
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, config, writeJson } from './lib.mjs';

const CACHE = path.join(ROOT, '.cache', 'catalog.json');
/** The repos behind the cPanel tools, by role. Everything else (widgets, routes, code paths) is scanned from them. */
export const REPOS = {
  web: 'hosting-web-apps',
  shell: 'hcx-micro-cpanel',
  ui: 'hosting-experience-ui',
  bff: 'pcx-bff-api',
  api: 'hosting-api',
  agent: 'hosting-agent',
};

// The scan reads origin/main, the code that ships, not whatever branch the local clone has checked out.
// Repos without origin/main fall back to the working tree.
const gitOut = (dir, args, input) => execFileSync('git', ['-C', dir, ...args], { input, maxBuffer: 512 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] });
const mainRef = (dir) => {
  try {
    gitOut(dir, ['rev-parse', '--verify', '--quiet', 'origin/main']);
    return 'origin/main';
  } catch {
    return null;
  }
};

const trees = new Map();
/** The repo containing an absolute path, with its file list on main (null when it has no origin/main). */
const repoOf = (abs) => {
  const ws = config().workspace;
  const repo = path.relative(ws, abs).split(path.sep)[0];
  if (!trees.has(repo)) {
    const dir = path.join(ws, repo);
    const ref = existsSync(dir) ? mainRef(dir) : null;
    const files = ref ? gitOut(dir, ['ls-tree', '-r', '--name-only', ref]).toString().split('\n').filter(Boolean) : null;
    const dirs = new Set(files?.flatMap((f) => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
    trees.set(repo, { dir, ref, files, fileSet: new Set(files), dirs, cache: new Map() });
  }
  const t = trees.get(repo);
  return t.files ? { ...t, rel: path.relative(t.dir, abs).split(path.sep).join('/') } : null;
};

/** Loads many files from main in one `git cat-file --batch` call. */
const prefetch = (t, rels) => {
  const todo = rels.filter((r) => !t.cache.has(r));
  if (!todo.length) return;
  const out = gitOut(t.dir, ['cat-file', '--batch'], todo.map((r) => `${t.ref}:${r}`).join('\n') + '\n');
  let at = 0;
  for (const rel of todo) {
    const nl = out.indexOf(10, at);
    const header = out.subarray(at, nl).toString();
    const size = Number(header.split(' ')[2]);
    if (/ missing$/.test(header) || Number.isNaN(size)) {
      t.cache.set(rel, '');
      at = nl + 1;
      continue;
    }
    t.cache.set(rel, out.subarray(nl + 1, nl + 1 + size).toString('utf8'));
    at = nl + 1 + size + 1;
  }
};

const read = (f) => {
  const t = repoOf(f);
  if (t) {
    if (!t.fileSet.has(t.rel)) return '';
    prefetch(t, [t.rel]);
    return t.cache.get(t.rel);
  }
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

const SKIP_DIR = /(^|\/)(node_modules|dist|build|coverage|\.[^/]+)(\/|$)/;
const exists = (p) => {
  const t = repoOf(p);
  return t ? t.rel === '' || t.dirs.has(t.rel) || t.fileSet.has(t.rel) : existsSync(p);
};
const isDir = (p) => {
  const t = repoOf(p);
  return t ? t.rel === '' || t.dirs.has(t.rel) : existsSync(p) && statSync(p).isDirectory();
};
const list = (dir) => {
  const t = repoOf(dir);
  if (!t) return existsSync(dir) ? readdirSync(dir) : [];
  const prefix = t.rel ? `${t.rel}/` : '';
  return [...new Set([...t.files, ...t.dirs].filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length).split('/')[0]))];
};

const walk = (dir, filter, out = []) => {
  const t = repoOf(dir);
  if (t) {
    const prefix = t.rel ? `${t.rel}/` : '';
    const hits = t.files.filter((f) => f.startsWith(prefix) && !SKIP_DIR.test(f.slice(prefix.length)) && filter(path.join(t.dir, f)));
    prefetch(t, hits);
    out.push(...hits.map((f) => path.join(t.dir, f)));
    return out;
  }
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.') || name === 'dist' || name === 'build' || name === 'coverage') continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, filter, out);
    else if (filter(p)) out.push(p);
  }
  return out;
};

const isSource = (p) => /\.(tsx?|jsx?)$/.test(p) && !/\.(test|spec|stories)\.|__tests__|fixtures|mocks?\//.test(p);

/** main's commit for each repo (HEAD when there is no origin/main), so the cache rebuilds when main moves. */
const repoHead = (dir) => {
  try {
    return gitOut(dir, ['rev-parse', mainRef(dir) ?? 'HEAD']).toString().trim();
  } catch {
    return null;
  }
};

const heads = (ws) => Object.fromEntries(Object.values(REPOS).map((r) => [r, repoHead(path.join(ws, r))]));

const countBy = (items) => items.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
const top = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k]) => k);
const tokens = (s = '') => s.toLowerCase().replace(/management|manager|accounts?|_|-|\s/g, ' ').split(' ').filter(Boolean);
const similar = (a, b) => tokens(a).some((t) => tokens(b).some((u) => t.startsWith(u.slice(0, 4)) || u.startsWith(t.slice(0, 4))));

// ---------------------------------------------------------------- scanners

function scanToolsPage(ws) {
  const file = path.join(ws, REPOS.shell, 'src/utils/toolsPage.ts');
  const src = read(file);
  const tools = [];
  let group = null;
  for (const chunk of src.split(/\bid:\s*'/).slice(1)) {
    const id = chunk.match(/^([^']+)'/)?.[1];
    const eid = chunk.match(/^[^']+',[\s\S]*?\beid:\s*'([^']+)'/)?.[1];
    const title = chunk.match(/^[^']+',\s*title:\s*'([^']+)'/)?.[1];
    if (title && !eid) {
      group = title;
      continue;
    }
    const stop = chunk.search(/\n\s*\},?\s*\n/);
    const body = stop > 0 ? chunk.slice(0, stop) : chunk;
    const toolPath = body.match(/path:\s*'tools\/([^']+)'/)?.[1];
    const label = body.match(/(?:label|name|title)(?:Key)?:\s*'([^']+)'/)?.[1];
    if (eid) tools.push({ id, eid, toolPath: toolPath ?? null, label: label ?? null, group, external: !toolPath });
  }
  return { file: path.relative(ws, file), tools };
}

function scanShellComponents(ws) {
  const dir = path.join(ws, REPOS.shell, 'src/components');
  const byToolId = {};
  for (const f of walk(dir, isSource)) {
    const src = read(f);
    const toolId = src.match(/useToolsBreadcrumbs\([^)]*?,\s*'([^']+)'\s*\)/)?.[1];
    const library = src.match(/library=["'](@[^"']+)["']/)?.[1];
    if (toolId) byToolId[toolId] = { file: path.relative(ws, f), library: library ?? null };
  }
  return byToolId;
}

function scanUiApps(ws) {
  const dir = path.join(ws, REPOS.ui, 'apps');
  if (!exists(dir)) return [];
  return list(dir)
    .filter((a) => exists(path.join(dir, a, 'package.json')))
    .map((app) => {
      const pkg = JSON.parse(read(path.join(dir, app, 'package.json')) || '{}');
      const calls = walk(path.join(dir, app), isSource).flatMap((f) => [...read(f).matchAll(/api\/hosting\/([a-z0-9-]+)/g)].map((m) => m[1]));
      return { app, path: path.relative(ws, path.join(dir, app)), package: pkg.name ?? null, bffPrefixes: top(countBy(calls)) };
    });
}

function scanBff(ws) {
  const base = path.join(ws, REPOS.bff, 'apps/bff/src');
  const routerDir = path.join(base, 'router/hosting');
  const prefixes = exists(routerDir) ? list(routerDir).filter((d) => isDir(path.join(routerDir, d))) : [];
  const RES_RE = /\/v1\/accounts\/\$\{(?:[^{}]|\{[^}]*\})*\}\/([a-z0-9_-]+)/g;
  const resourcesIn = (src) => top(countBy([...src.matchAll(RES_RE)].map((m) => m[1])));
  const errorsIn = (src) => [...new Set([...src.matchAll(/['"`](Cannot [^'"`]{4,80})['"`]/g)].map((m) => m[1]))];

  // Shared clients (e.g. services/hosting-api/hosting-api-client.ts): method name → hosting-api resources.
  const clientMethods = {};
  for (const f of walk(path.join(base, 'services'), (p) => isSource(p) && /client/.test(path.basename(p)))) {
    const parts = read(f).split(/\n\s*(?:public\s+|private\s+)?async\s+(?=\w+\s*\()/);
    for (const part of parts.slice(1)) {
      const name = part.match(/^(\w+)/)[1];
      const res = resourcesIn(part.split(/\n\s*(?:public\s+|private\s+)?async\s+/)[0]);
      if (res.length) clientMethods[name] = res;
    }
  }

  const services = walk(path.join(base, 'services/hosting'), isSource).map((f) => {
    const src = read(f);
    return { file: path.relative(ws, f), name: path.basename(f).replace(/\.(tsx?|jsx?)$/, ''), resources: resourcesIn(src), errors: errorsIn(src) };
  });
  return {
    prefixes: prefixes.map((p) => {
      const svc = services.filter((s) => s.name === p || s.name.startsWith(`${p}-`));
      const own = [
        ...walk(path.join(routerDir, p), isSource),
        ...walk(path.join(base, 'controllers/hosting', p), isSource),
      ].map(read);
      const viaClients = own.flatMap((src) => [...src.matchAll(/\.(\w+)\(/g)].flatMap((m) => clientMethods[m[1]] ?? []));
      return {
        prefix: p,
        router: path.relative(ws, path.join(routerDir, p)),
        controllers: exists(path.join(base, 'controllers/hosting', p)) ? path.relative(ws, path.join(base, 'controllers/hosting', p)) : null,
        services: svc.map((s) => s.file),
        apiResources: top(countBy([...svc.flatMap((s) => s.resources), ...own.flatMap(resourcesIn), ...viaClients])),
        errorMessages: [...new Set([...svc.flatMap((s) => s.errors), ...own.flatMap(errorsIn)])].slice(0, 20),
      };
    }),
  };
}

function scanApi(ws) {
  const base = path.join(ws, REPOS.api);
  const routerFiles = walk(path.join(base, 'cmd'), (p) => /router.*\.go$/.test(p) && !p.endsWith('_test.go'));
  const routes = [];
  for (const f of routerFiles) {
    for (const m of read(f).matchAll(/\.(GET|POST|PUT|PATCH|DELETE)\("([^"]+)",\s*r\.handlers\.(\w+)\.(\w+)/g)) {
      const res = m[2].match(/^\/accounts\/:[^/]+\/([^/]+)/)?.[1] ?? null;
      routes.push({ method: m[1], path: `/v1${m[2].replace(/:identifier|:account_id|:id/, '{account}')}`, resource: res, handler: `${m[3]}.${m[4]}`, group: m[3] });
    }
  }
  const pkgs = exists(path.join(base, 'internal')) ? list(path.join(base, 'internal')) : [];
  const groupPkg = (g) => {
    const l = g.toLowerCase();
    return pkgs.find((p) => p === l) ?? pkgs.find((p) => l.startsWith(p) || p.startsWith(l)) ?? pkgs.find((p) => similar(p, g)) ?? null;
  };
  const resources = {};
  for (const r of routes) {
    if (!r.resource) continue;
    const e = (resources[r.resource] ??= { resource: r.resource, groups: new Set(), routes: [] });
    e.groups.add(r.group);
    e.routes.push(`${r.method} ${r.path}`);
  }
  return Object.values(resources).map((e) => {
    const groups = [...e.groups];
    return { resource: e.resource, groups, packages: [...new Set(groups.map(groupPkg).filter(Boolean))].map((p) => `internal/${p}`), routes: e.routes };
  });
}

// ------------------------------------------------------------------- build

export function buildCatalog() {
  const ws = config().workspace;
  const tp = scanToolsPage(ws);
  const shell = scanShellComponents(ws);
  const apps = scanUiApps(ws);
  const bff = scanBff(ws);
  const api = scanApi(ws);
  const usedPrefixes = new Set();
  const usedResources = new Set();

  const widgets = tp.tools.map((t) => {
    const comp = shell[t.id] ?? null;
    const libName = comp?.library?.split('/').pop();
    const app =
      apps.find((a) => comp?.library && a.package === comp.library) ??
      apps.find((a) => libName && a.app === libName) ??
      apps.find((a) => t.toolPath && (a.app === t.toolPath || similar(a.app, t.toolPath) || similar(a.app, t.eid)));
    const prefixes = (app?.bffPrefixes ?? []).filter((p) => bff.prefixes.some((b) => b.prefix === p) && !['server', 'account', 'accounts'].includes(p));
    const bffEntries = bff.prefixes.filter((b) => prefixes.includes(b.prefix));
    const resources = [...new Set(bffEntries.flatMap((b) => b.apiResources))].filter((r) => !['get', 'change', 'server', 'generate'].includes(r));
    const apiEntries = api.filter((a) => resources.includes(a.resource));
    prefixes.forEach((p) => usedPrefixes.add(p));
    resources.forEach((r) => usedResources.add(r));
    return {
      id: t.id,
      eid: t.eid,
      label: t.label,
      group: t.group,
      toolPath: t.toolPath,
      external: t.external,
      prodUrl: t.toolPath ? `host.godaddy.com/webhosting/cpanel/account/<accountGuid>/tools/${t.toolPath}` : null,
      clickEvent: `hosting.myh.cPanel.account.tools.${t.eid}.click`,
      shell: comp?.file ?? null,
      library: comp?.library ?? null,
      uiApp: app?.path ?? null,
      bffPrefixes: prefixes,
      bffRouters: bffEntries.map((b) => b.router),
      bffControllers: bffEntries.map((b) => b.controllers).filter(Boolean),
      bffServices: [...new Set(bffEntries.flatMap((b) => b.services))],
      bffErrorMessages: bffEntries.flatMap((b) => b.errorMessages),
      apiResources: resources,
      apiPackages: [...new Set(apiEntries.flatMap((a) => a.packages))],
      apiRoutes: apiEntries.flatMap((a) => a.routes),
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    workspace: ws,
    heads: heads(ws),
    sources: { toolsPage: tp.file },
    widgets,
    otherBffPrefixes: bff.prefixes.filter((b) => !usedPrefixes.has(b.prefix)).map((b) => ({ prefix: b.prefix, apiResources: b.apiResources })),
    otherApiResources: api.filter((a) => !usedResources.has(a.resource)).map((a) => ({ resource: a.resource, packages: a.packages, routes: a.routes.length })),
    apiRoutes: api.flatMap((a) => a.routes.map((r) => ({ route: r, resource: a.resource, tool: widgets.find((w) => w.apiResources.includes(a.resource))?.eid ?? null }))),
    uiAppsWithoutTool: apps.filter((a) => !widgets.some((w) => w.uiApp === a.path)).map((a) => ({ app: a.path, bffPrefixes: a.bffPrefixes })),
  };
}

/** Returns the cached catalog, rebuilding it when missing or when any scanned repo's HEAD changed. */
export function loadCatalog({ force = false } = {}) {
  const ws = config().workspace;
  if (!force && existsSync(CACHE)) {
    try {
      const cached = JSON.parse(readFileSync(CACHE, 'utf8'));
      const now = heads(ws);
      if (cached.workspace === ws && Object.entries(now).every(([r, h]) => cached.heads?.[r] === h)) return cached;
    } catch {
      /* rebuild */
    }
  }
  const cat = buildCatalog();
  writeJson(CACHE, cat);
  return cat;
}

/**
 * Turns a logged hosting-api path into the router's own template, for every route on main:
 * `/v1/accounts/<guid>/mysql/databases/wordpress` → `/v1/accounts/{account}/mysql/databases/{name}`.
 * Paths the router doesn't know keep generic placeholders for ids, domains and numbers.
 */
export function routeMatcher(cat) {
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  const templates = [...new Set((cat?.apiRoutes ?? []).map((r) => r.route.split(' ')[1]))].map((t) => {
    const parts = t.split('/');
    return {
      template: t.replace(/:([A-Za-z_]+)/g, '{$1}'),
      re: new RegExp(`^${parts.map((p) => (/^(:[A-Za-z_]+|\{[^}]+\})$/.test(p) ? '[^/]+' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')}/?$`),
      literals: parts.filter((p) => p && !/^(:|\{)/.test(p)).length,
    };
  });
  const generic = (p) =>
    p
      .replace(UUID, '{account}')
      .replace(/\/(?=[^/]*\.)[^/]+(?=\/|$)/g, '/{domain}')
      .replace(/\/\d+(?=\/|$)/g, '/{n}');
  return (p = '') => {
    const clean = p.split('?')[0];
    const hit = templates.filter((t) => t.re.test(clean)).sort((a, b) => b.literals - a.literals)[0];
    return hit ? hit.template : generic(clean);
  };
}

/** Maps a BFF transaction name or hosting-api route to a widget eid, or null. */
export function toolMatcher(cat) {
  const byPrefix = new Map();
  const byResource = new Map();
  for (const w of cat.widgets) {
    w.bffPrefixes.forEach((p) => byPrefix.set(p, w.eid));
    w.apiResources.forEach((r) => byResource.set(r, w.eid));
  }
  return (route = '') => {
    const bffHit = route.match(/\/api\/hosting\/([a-z0-9-]+)\//)?.[1];
    if (bffHit && byPrefix.has(bffHit)) return byPrefix.get(bffHit);
    const res = route.match(/\/v1\/accounts\/[^/]+\/([a-z0-9_-]+)/)?.[1];
    if (res && byResource.has(res)) return byResource.get(res);
    return null;
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cat = loadCatalog({ force: process.argv.includes('--force') });
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(cat, null, 2));
  } else {
    for (const w of cat.widgets) {
      console.log(`${(w.label || w.id).padEnd(22)} ${String(w.toolPath ?? '(external)').padEnd(20)} ui=${w.uiApp ?? '—'}  bff=${w.bffPrefixes.join(',') || '—'}  api=${w.apiResources.join(',') || '—'}  pkg=${w.apiPackages.join(',') || '—'}`);
    }
    if (cat.uiAppsWithoutTool.length) console.log(`\nUI apps not on the tools page: ${cat.uiAppsWithoutTool.map((a) => path.basename(a.app)).join(', ')}`);
    if (cat.otherApiResources.length) console.log(`hosting-api resources not linked to a tool: ${cat.otherApiResources.map((a) => a.resource).join(', ')}`);
    console.log(`\n${CACHE}`);
  }
}
