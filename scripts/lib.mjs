// Shared helpers for the investigate-hosting skill. Node 18+, no dependencies.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Dashboard source files in the repo. */
export const DASHBOARD_SRC = path.join(ROOT, 'dashboard');
/**
 * Where the dashboard is served from. Outside ~/Documents, ~/Desktop and ~/Downloads, because macOS privacy
 * protection stops browsers reading file:// pages there (ERR_ACCESS_DENIED).
 */
export const DASHBOARD_DIR = process.env.HI_DASHBOARD_DIR || path.join(os.homedir(), '.hosting-rca');
export const DATA_DIR = path.join(DASHBOARD_DIR, 'data');

/** Copies index.html, app.js and styles.css to DASHBOARD_DIR when they changed in the repo. */
export const syncDashboard = () => {
  mkdirSync(DATA_DIR, { recursive: true });
  for (const f of ['index.html', 'app.js', 'styles.css']) {
    const src = path.join(DASHBOARD_SRC, f);
    const dst = path.join(DASHBOARD_DIR, f);
    if (!existsSync(dst) || statSync(src).mtimeMs > statSync(dst).mtimeMs) copyFileSync(src, dst);
  }
};

// ---------------------------------------------------------------- config

export const loadEnv = () => {
  const file = path.join(ROOT, '.env');
  const fromFile = existsSync(file)
    ? Object.fromEntries(
        readFileSync(file, 'utf8')
          .split('\n')
          .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
          .filter(Boolean)
          .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')])
      )
    : {};
  return { ...fromFile, ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k in fromFile && process.env[k])) };
};

/**
 * Kibana environments. Only API keys belong in .env; everything here can still be overridden there by name
 * (non-prod names are unprefixed, prod names start with PROD_).
 */
export const ENVIRONMENTS = {
  nonprod: {
    label: 'non-prod',
    prefix: '',
    bffUrl: 'https://wingcorepx-non-prod-usw2.kb.us-west-2.aws.found.io:9243',
    apiUrl: 'https://cpanelprov-non-prod-usw2.kb.us-west-2.aws.found.io:9243',
    diablo: 'diablo-nonprod-essp-dp-*',
  },
  prod: {
    label: 'prod',
    prefix: 'PROD_',
    bffUrl: 'https://wingcorepx-prod-usw2.kb.us-west-2.aws.found.io:9243',
    apiUrl: 'https://cpanelprov-prod-usw2.kb.us-west-2.aws.found.io:9243',
    diablo: 'diablo-prod-essp-dp-*',
  },
};

export const config = (envName = 'nonprod') => {
  const env = loadEnv();
  const profile = ENVIRONMENTS[envName] ?? ENVIRONMENTS.nonprod;
  const v = (key, fallback = '') => env[`${profile.prefix}${key}`] || fallback;
  return {
    env,
    envName: envName in ENVIRONMENTS ? envName : 'nonprod',
    environment: profile.label,
    clusters: {
      bff: {
        name: `BFF (wingcorepx ${profile.label})`,
        url: v('BFF_KIBANA_URL', profile.bffUrl).replace(/\/$/, ''),
        space: v('BFF_KIBANA_SPACE', 'hosting'),
        key: v('BFF_KIBANA_API_KEY'),
      },
      api: {
        name: `hosting-api (cpanelprov ${profile.label})`,
        url: v('HOSTING_API_KIBANA_URL', profile.apiUrl).replace(/\/$/, ''),
        space: v('HOSTING_API_KIBANA_SPACE'),
        key: v('HOSTING_API_KIBANA_API_KEY'),
      },
    },
    index: {
      bffTraces: v('BFF_TRACE_INDEX', 'traces-apm-*'),
      bffErrors: v('BFF_ERROR_INDEX', 'logs-apm.error-*'),
      apiLogs: v('HOSTING_API_INDEX', 'logs-gdelastic.katana.*-*'),
      apiService: v('HOSTING_API_SERVICE', 'hosting-api'),
      apiTraces: v('HOSTING_API_TRACE_INDEX', 'traces-apm-*,logs-apm.error-*'),
      diablo: v('DIABLO_INDEX', profile.diablo),
    },
    links: {
      entitlements: env.ENTITLEMENTS_URL || 'https://fulfillment-ui-int.cp.api.prod.godaddy.com/entitlements',
      impersonate: env.IMPERSONATE_URL || 'https://ctk.int.godaddy.com/',
      fullstoryOrg: env.FULLSTORY_ORG_ID || 'YKBRC',
      agentHealth:
        env.GRAFANA_AGENT_URL ||
        'https://grafana.monitoring.gd3p.tools/d/hosting-agent-overview-main/hosting-agent-overview?orgId=7&var-env=prod&refresh=5m&from=now-1h&to=now&timezone=browser&var-datasource=ded1t7au6uneoa&var-instance=$__all',
    },
    workspace: env.HOSTING_WORKSPACE || path.resolve(ROOT, '..'),
  };
};

/** Environments whose two Kibana keys are both set, preferred one first. */
export const configuredEnvs = () => {
  const preferred = loadEnv().DEFAULT_ENV || 'prod';
  return Object.keys(ENVIRONMENTS)
    .filter((name) => {
      const c = config(name).clusters;
      return c.bff.url && c.bff.key && c.api.url && c.api.key;
    })
    .sort((a, b) => Number(b === preferred) - Number(a === preferred));
};

export const kibanaBase = (cluster) => `${cluster.url}${cluster.space ? `/s/${cluster.space}` : ''}`;

// ------------------------------------------------------- read-only search

// Every Elasticsearch call goes through this allowlist. POST is only allowed where ES uses it for reads.
const READ_ONLY = [
  { method: 'GET', re: /^(_cat\/indices|_cat\/aliases|_resolve\/index)\b/ },
  { method: 'GET', re: /^[^_/][^/]*\/(_field_caps|_mapping)\b/ },
  { method: 'POST', re: /^([^_/][^/]*\/)?(_search|_count|_field_caps)(\?|$)/ },
  { method: 'POST', re: /^_query(\?|$)/ },
];

export const isReadOnly = (method, esPath) =>
  READ_ONLY.some((r) => r.method === method.toUpperCase() && r.re.test(esPath));

export const esRequest = async (cluster, method, esPath, body) => {
  if (!isReadOnly(method, esPath)) throw new Error(`refused: ${method} ${esPath} is not a read-only call`);
  if (!cluster.url || !cluster.key) throw new Error(`${cluster.name}: URL or API key missing in .env`);
  const res = await fetch(
    `${kibanaBase(cluster)}/api/console/proxy?path=${encodeURIComponent(esPath)}&method=${method.toUpperCase()}`,
    {
      method: 'POST',
      headers: { Authorization: `ApiKey ${cluster.key}`, 'kbn-xsrf': 'true', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }
  );
  const text = await res.text();
  if (!res.ok) throw new Error(`${cluster.name}: HTTP ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
};

export const search = (cluster, index, body) =>
  esRequest(cluster, 'POST', `${index}/_search?ignore_unavailable=true&allow_no_indices=true`, body);

// --------------------------------------------------------- identifiers

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const detectIdentifier = (raw) => {
  const value = raw.trim();
  if (/app\.fullstory\.com\//.test(value)) return { type: 'fullstory-url', value };
  if (/^\d{4,12}$/.test(value)) return { type: 'shopper', value };
  if (UUID.test(value)) return { type: 'uuid', value: value.toLowerCase() };
  if (/^[0-9a-f]{32}$/i.test(value)) return { type: 'trace', value: value.toLowerCase() };
  return { type: 'text', value };
};

// --------------------------------------------------------- report store

export const newId = (subject) => {
  const d = new Date();
  const stamp = d.toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  return `${stamp}-${String(subject).replace(/[^a-z0-9]+/gi, '').slice(0, 16) || 'case'}`;
};

export const caseDir = (id) => path.join(DATA_DIR, id);
const reportJson = (id) => path.join(caseDir(id), 'report.json');

const writeAtomic = (file, contents) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, contents);
  renameSync(`${file}.tmp`, file);
};

export const writeJson = (file, value) => writeAtomic(file, JSON.stringify(value, null, 2));

export const readReport = (id) => JSON.parse(readFileSync(reportJson(id), 'utf8'));

/** Saves the report and the `.js` twin the dashboard loads over file:// (where fetch() is blocked). */
export const saveReport = (report) => {
  report.updatedAt = new Date().toISOString();
  writeJson(reportJson(report.id), report);
  writeAtomic(path.join(DATA_DIR, `${report.id}.js`), `window.HI && HI.receiveReport(${JSON.stringify(report)});\n`);
  rebuildIndex();
  return report;
};

export const rebuildIndex = () => {
  syncDashboard();
  const items = readdirSync(DATA_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(reportJson(d.name)))
    .map((d) => {
      const r = readReport(d.name);
      return {
        id: r.id,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        status: r.status,
        input: r.input?.raw,
        shopperId: r.subject?.shopperId ?? null,
        headline: r.verdict?.headline ?? null,
        severity: r.verdict?.severity ?? null,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  writeAtomic(path.join(DATA_DIR, 'index.js'), `window.HI && HI.receiveIndex(${JSON.stringify(items)});\n`);
  return items;
};

export const dashboardUrl = (id) => `file://${path.join(DASHBOARD_DIR, 'index.html')}${id ? `#/case/${encodeURIComponent(id)}` : ''}`;

/** Browsers that keep the #fragment and allow file:// scripts when given the URL directly. */
const CHROMIUM = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Arc', 'Chromium'];

/** Opens a case. Chromium gets the full URL; anything else gets index.html, which reads data/focus.js. */
export const openDashboard = async (id) => {
  const { spawn } = await import('node:child_process');
  syncDashboard();
  if (id) writeAtomic(path.join(DATA_DIR, 'focus.js'), `window.HI && HI.focus(${JSON.stringify(id)}, ${Date.now()});\n`);
  const url = dashboardUrl(id);
  const detached = (cmd, args) => spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
  if (process.platform === 'darwin') {
    const app = CHROMIUM.map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`).find((p) => existsSync(p));
    if (app) detached(app, [url]);
    else detached('open', [dashboardUrl()]);
  } else {
    detached(process.platform === 'win32' ? 'explorer' : 'xdg-open', [url]);
  }
  return url;
};

export const PHASES = [
  { id: 'resolve', label: 'Identify customer' },
  { id: 'bff', label: 'BFF & UI logs' },
  { id: 'api', label: 'hosting-api & agent' },
  { id: 'fullstory', label: 'FullStory sessions' },
  { id: 'code', label: 'Code & changes' },
  { id: 'correlate', label: 'Correlate & history' },
  { id: 'report', label: 'Verdict & reply' },
];
