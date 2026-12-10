// Hosting RCA dashboard. Static: data arrives as <script> files written by scripts/*.mjs,
// because fetch() is unavailable on file://. While a case is running its data file is re-loaded.
(() => {
  'use strict';

  const POLL_MS = 3000;
  const state = { index: [], reports: {}, caseId: null, section: 'overview', atab: new URLSearchParams(location.search).get('tab') || 'summary', logLayer: 'all', logAll: {}, focusAt: 0 };
  const SECTIONS = [
    ['overview', 'Overview', 'gauge'],
    ['logs', 'Logs', 'logs'],
    ['traces', 'Traces', 'apm'],
    ['analysis', 'Analysis', 'sparkle'],
    ['fixes', 'Recommendations', 'bolt'],
  ];

  // ----------------------------------------------------------------- data

  const loadScript = (src) => {
    const el = document.createElement('script');
    el.src = `${src}?t=${Date.now()}`;
    el.onload = el.onerror = () => el.remove();
    document.head.appendChild(el);
  };

  window.HI = {
    focus(id, at) {
      if (at <= state.focusAt) return;
      const first = state.focusAt === 0;
      state.focusAt = at;
      if ((first && !location.hash) || (!first && id !== state.caseId)) location.hash = `#/case/${encodeURIComponent(id)}`;
    },
    receiveIndex(list) {
      state.index = list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      renderSide();
      if (!state.caseId && !location.hash && state.index[0]) location.hash = `#/case/${state.index[0].id}`;
      else if (!state.caseId) renderMain();
    },
    receiveReport(report) {
      const prev = state.reports[report.id];
      if (prev && prev.updatedAt === report.updatedAt) return;
      state.reports[report.id] = report;
      if (report.id === state.caseId) renderMain();
    },
  };

  const caseFromHash = () => {
    const m = location.hash.match(/^#\/case\/([^/]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  };
  const sectionFromHash = () => {
    const m = location.hash.match(/^#\/case\/[^/]+\/(\w+)/);
    return SECTIONS.some(([id]) => id === m?.[1]) ? m[1] : 'overview';
  };
  const go = (section, patch = {}) => {
    Object.assign(state, patch);
    location.hash = `#/case/${encodeURIComponent(state.caseId)}${section === 'overview' ? '' : `/${section}`}`;
  };

  const poll = () => {
    loadScript('data/focus.js');
    loadScript('data/index.js');
    const r = state.caseId && state.reports[state.caseId];
    if (state.caseId && (!r || r.status === 'running')) loadScript(`data/${encodeURIComponent(state.caseId)}.js`);
  };

  window.addEventListener('hashchange', () => route());

  function route() {
    const id = caseFromHash();
    if (id !== state.caseId) Object.assign(state, { caseId: id, logLayer: 'all', logAll: {} });
    state.section = sectionFromHash();
    renderSide();
    renderMain();
    if (id && !state.reports[id]) loadScript(`data/${encodeURIComponent(id)}.js`);
  }

  // -------------------------------------------------------------- helpers

  function h(tag, attrs, ...children) {
    const el = document.createElementNS(attrs?.svg ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml', tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false || k === 'svg') continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const s = (tag, attrs, ...c) => h(tag, { ...attrs, svg: true }, ...c);

  const ICONS = {
    logs: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5',
    github: 'M9 19c-5 1.5-5-2.5-7-3m14 6v-3.9a3.4 3.4 0 0 0-.9-2.6c3.1-.3 6.4-1.5 6.4-7A5.4 5.4 0 0 0 20 4.8 5 5 0 0 0 19.9 1S18.7.7 16 2.5a13.4 13.4 0 0 0-7 0C6.3.7 5.1 1 5.1 1A5 5 0 0 0 5 4.8a5.4 5.4 0 0 0-1.5 3.7c0 5.4 3.3 6.6 6.4 7A3.4 3.4 0 0 0 9 18.1V22',
    alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
    apm: 'M22 12h-4l-3 9L9 3l-3 9H2',
    replay: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM10 8l6 4-6 4z',
    server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
    key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3',
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    ext: 'M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5',
    check: 'M5 12l5 5L20 7',
    x: 'M6 6l12 12M18 6 6 18',
    minus: 'M6 12h12',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    back: 'M19 12H5M12 19l-7-7 7-7',
    chev: 'M9 6l6 6-6 6',
    layers: 'M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5',
    code: 'M16 18l6-6-6-6M8 6l-6 6 6 6',
    box: 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12',
    sparkle: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z',
    bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
    chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
    gauge: 'M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0',
    sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
    moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  };
  const icon = (name, size = 14, sw = 2) =>
    s('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, s('path', { d: ICONS[name] }));

  const fmtTime = (t) => (t ? new Date(t).toISOString().slice(11, 16) : '');
  const fmtDay = (t) => (t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
  const fmtRange = (a, b) => (!a ? '' : fmtDay(a) === fmtDay(b) || !b ? `${fmtDay(a)} ${fmtTime(a)}–${fmtTime(b || a)} UTC` : `${fmtDay(a)} ${fmtTime(a)} – ${fmtDay(b)} ${fmtTime(b)} UTC`);
  const ago = (t) => {
    const m = Math.round((Date.now() - new Date(t)) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    if (m < 1440) return `${Math.round(m / 60)}h ago`;
    return `${Math.round(m / 1440)}d ago`;
  };
  const titleCase = (x) => String(x || '').replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const sentences = (text) => String(text || '').split(/(?<=[.!?])\s+(?=[A-Z0-9“"'(])/).filter(Boolean);
  const ext = { target: '_blank', rel: 'noopener' };
  const sevTone = { critical: 'fail', high: 'fail', medium: 'warn', low: 'ok', none: 'ok' };
  const statusText = (statuses) => Object.entries(statuses || {}).map(([c, n]) => `${c} ×${n}`).join(' · ');

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 2000);
  }
  async function copy(text, what) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(`${what} copied`);
  }
  /** Slack's composer ignores <url|label> when pasted but keeps rich-text links, so the update is copied as HTML too. */
  function slackHtml(mrkdwn) {
    const links = [];
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    return esc(mrkdwn.replace(/<(https?:[^|>]+)\|([^>]+)>/g, (_, url, label) => `\u0000${links.push([url, label]) - 1}\u0000`))
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<b>$2</b>')
      .replace(/(^|[\s(])_([^_\n]+)_/g, '$1<i>$2</i>')
      .replace(/\u0000(\d+)\u0000/g, (_, i) => `<a href="${esc(links[i][0])}">${esc(links[i][1])}</a>`)
      .replace(/\n/g, '<br>');
  }
  async function copySlack(mrkdwn) {
    const html = slackHtml(mrkdwn);
    const text = mrkdwn.replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2 ($1)');
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    } catch {
      const div = h('div', { contenteditable: 'true', style: 'position:fixed;opacity:0' });
      div.innerHTML = html;
      document.body.appendChild(div);
      const range = document.createRange();
      range.selectNodeContents(div);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      document.execCommand('copy');
      div.remove();
    }
    toast('Slack update copied: paste it into Slack');
  }
  const copyBtn = (text, what) => h('button', { class: 'icon-btn', title: `Copy ${what}`, 'aria-label': `Copy ${what}`, onclick: (e) => (e.stopPropagation(), copy(text, what)) }, icon('copy', 13));
  const linkBtn = (ic, label, url, cls = 'btn') => (url ? h('a', { class: cls, href: url, ...ext }, icon(ic), label) : null);
  const rerender = (patch) => () => {
    Object.assign(state, patch);
    renderMain();
  };

  // ---------------------------------------------------------------- theme

  const themeBtn = document.getElementById('theme-toggle');
  function paintThemeButton() {
    const dark = document.documentElement.dataset.theme === 'dark';
    themeBtn.replaceChildren(icon(dark ? 'sun' : 'moon', 15), dark ? 'Light mode' : 'Dark mode');
  }
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('hi-theme', next);
    paintThemeButton();
  });
  paintThemeButton();

  // ------------------------------------------------------------ derived data

  const shopperOf = (r) => r.subject?.shopperId || null;
  const queriesOf = (r) => Object.fromEntries((r.queries || []).map((q) => [q.id, q]));
  const QUERY_NAME = [
    [/^hosting-api requests/, 'API requests'],
    [/^hosting-api error/, 'API errors'],
    [/^failed spans/, 'Agent spans'],
    [/^BFF requests/, 'BFF requests'],
    [/^BFF errors/, 'BFF errors'],
  ];
  const queryName = (q) => QUERY_NAME.find(([re]) => re.test(q.label))?.[1] || q.label;

  const apmLink = (r, traceId) => {
    const sample = r.quickLinks?.apmTrace || (r.links || []).find((l) => l.url.includes('/app/apm/link-to/trace/'))?.url;
    return sample && traceId ? sample.replace(/trace\/[^?#/]+/, `trace/${traceId}`) : null;
  };

  /** Failure groups from gather; older reports only have failureChains. */
  function failuresOf(r) {
    if (r.failures) return r.failures;
    const groups = new Map();
    for (const c of r.failureChains || []) {
      const g = groups.get(c.api) || { layer: 'api', operation: c.api, statuses: {}, count: 0, first: c.t, last: c.t, apiError: c.apiError, bff: c.customerAction ? { action: c.customerAction, status: c.bffStatus, error: c.bffError } : null, agent: null, traceId: c.traceId, requestId: c.requestId, queries: [] };
      g.count += c.count || 1;
      g.statuses[c.apiStatus] = (g.statuses[c.apiStatus] || 0) + (c.count || 1);
      g.last = c.tEnd || c.t;
      const span = (c.failedSpans || []).find((x) => x.destination === 'hostagent');
      if (span) g.agent = { span: span.name, server: span.server, status: span.status, error: c.traceErrors?.[0] };
      groups.set(c.api, g);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  }

  const serverOf = (r) => {
    if (r.server) return r.server;
    const top = (r.servers || []).slice().sort((a, b) => b.failures - a.failures || b.calls - a.calls)[0];
    if (!top) return null;
    const [short, ...rest] = top.server.split('.');
    const dc = rest.slice(0, -2).find((l) => /^[a-z]+\d+$/.test(l))?.toUpperCase() ?? null;
    return { host: top.server, short, datacenter: dc, environment: /test-secureserver/.test(top.server) ? 'test' : 'prod', calls: top.calls, failures: top.failures, agentLog: '/var/log/hosting-agent/hosting-agent.log' };
  };

  const widgetName = (r) => {
    const tool = failuresOf(r)[0]?.tool;
    const mapped = (r.codeMap || []).find((w) => tool && String(w.widget).toLowerCase().replace(/\s+/g, '-') === tool)?.widget;
    return mapped || (tool ? titleCase(tool) : r.codeMap?.[0]?.widget || null);
  };
  const envLabel = (e) => ({ 'non-prod': 'Non-prod', nonprod: 'Non-prod', prod: 'Prod' })[String(e).toLowerCase()] || e;

  const caseTitle = (r) => {
    if (r.verdict?.title) return r.verdict.title.replace(/^Shopper\s+\S+\s+[—-]\s+/, '');
    const w = widgetName(r);
    if (w && failuresOf(r).length) return `${w} failing`;
    return shopperOf(r) ? `Shopper ${shopperOf(r)}` : r.input?.raw || r.id;
  };

  /** Three RCA lines; older verdicts only have headline and rootCause. */
  const rcaLines = (v) => (v?.rca?.length ? v.rca : [v?.headline, ...sentences(v?.rootCause)].filter(Boolean).slice(0, 3));

  const errorCode = (text) => String(text || '').match(/code=([a-z_]+)/)?.[1] || null;

  const LAYERS = ['ui', 'bff', 'api', 'agent', 'cpanel'];
  const LAYER_META = {
    ui: { label: 'Shopper', icon: 'user' },
    bff: { label: 'BFF', icon: 'layers' },
    api: { label: 'hosting-api', icon: 'code' },
    agent: { label: 'hosting-agent', icon: 'box' },
    cpanel: { label: 'cPanel', icon: 'server' },
  };
  const PILL = { saw: 'Saw errors', ok: 'Healthy', fail: 'Failing', warn: 'Errors', pass: 'Passed through', unknown: 'No data' };

  function originLayer(v) {
    if (!v) return null;
    if (LAYERS.includes(v.layer)) return v.layer;
    const c = String(v.category || '').toLowerCase();
    if (/cpanel|uapi|account|quota|suspend/.test(c)) return 'cpanel';
    if (/agent|server|network/.test(c)) return 'agent';
    if (/hosting-api|\bapi\b/.test(c)) return 'api';
    if (/bff/.test(c)) return 'bff';
    if (/ui|customer|input/.test(c)) return 'ui';
    return null;
  }

  /** One row per layer: status, one-line note, and what to open when it's expanded. */
  function services(r) {
    const k = r.kpis || {};
    const f = failuresOf(r)[0];
    const sv = serverOf(r);
    const origin = originLayer(r.verdict);
    const sessions = r.sessions || [];
    const agentErr = f?.agent ? `Returns ${f.agent.status ?? '5xx'}${errorCode(f.agent.error) ? ` (${errorCode(f.agent.error)})` : ''}` : null;
    const rows = {
      ui: { status: sessions.length ? (failuresOf(r).length ? 'saw' : 'ok') : 'unknown', note: r.verdict?.customerImpact || (sessions.length ? `${sessions.length} FullStory session${sessions.length > 1 ? 's' : ''}` : 'No FullStory session found') },
      bff: { status: k.bffFailures ? 'warn' : k.bffRequests ? 'ok' : 'unknown', note: f?.bff?.error ? `“${f.bff.error}”` : k.bffRequests ? `${k.bffFailures || 0} of ${k.bffRequests} requests failed` : 'No requests' },
      api: { status: k.apiFailures ? 'warn' : k.apiRequests ? 'ok' : 'unknown', note: f?.apiError ? f.apiError.replace(/\s*\(code=.*$/, '') : k.apiRequests ? `${k.apiFailures || 0} of ${k.apiRequests} requests failed` : 'No requests' },
      agent: { status: f?.agent ? 'warn' : sv ? 'ok' : 'unknown', note: agentErr || (sv ? `${sv.calls ?? '?'} calls, ${sv.failures ?? 0} failed` : 'Server unknown') },
      cpanel: { status: 'unknown', note: f?.agent ? 'Real reason is only in hosting-agent.log' : 'Not reached' },
    };
    if (origin) {
      rows[origin].status = 'fail';
      for (const l of LAYERS.slice(1, LAYERS.indexOf(origin))) if (rows[l].status === 'warn') rows[l] = { status: 'pass', note: `Passed the ${LAYER_META[origin].label} error through` };
      if (origin === 'cpanel') rows.cpanel.note = r.verdict?.keyReason || rows.cpanel.note;
    }
    for (const [id, x] of Object.entries(r.analysis?.layers || {})) if (rows[id] && x.summary) rows[id] = { ...rows[id], note: x.summary };
    for (const o of r.services || []) if (rows[o.id]) rows[o.id] = { ...rows[o.id], status: o.status || rows[o.id].status, note: o.note || rows[o.id].note };
    return LAYERS.map((id) => ({ id, ...LAYER_META[id], ...rows[id] }));
  }

  // ------------------------------------------------------------------ side

  function renderSide() {
    const r = state.caseId && state.reports[state.caseId];
    const nav = document.getElementById('section-nav');
    const counts = r ? { logs: failuresOf(r).reduce((n, g) => n + logLines(r, g).length, 0), traces: failuresOf(r).length, analysis: (r.findings || []).length, fixes: (r.recommendations || []).length } : {};
    nav.replaceChildren(
      ...(r
        ? SECTIONS.map(([id, label, ic]) =>
            h('a', { href: `#/case/${encodeURIComponent(r.id)}${id === 'overview' ? '' : `/${id}`}`, class: 'nav-item', 'aria-current': state.section === id ? 'page' : null }, icon(ic, 15), label, counts[id] ? h('span', { class: 'count' }, counts[id]) : null)
          )
        : [])
    );
    const list = document.getElementById('case-list');
    list.replaceChildren(
      ...state.index.map((c) =>
        h(
          'li',
          null,
          h(
            'a',
            { href: `#/case/${encodeURIComponent(c.id)}`, 'aria-current': c.id === state.caseId ? 'page' : null },
            h('div', { class: 'case-top' }, c.shopperId ? `Shopper ${c.shopperId}` : c.input, h('span', { class: `dot ${c.status === 'running' ? 'live' : sevTone[c.severity] || ''}` })),
            h('div', { class: 'case-sub' }, c.status === 'running' ? 'Investigating…' : c.headline || ago(c.updatedAt))
          )
        )
      )
    );
    if (!state.index.length) list.replaceChildren(h('li', { class: 'case-sub', style: 'padding:8px 10px' }, 'No investigations yet.'));
  }

  // ------------------------------------------------------------------ main

  function renderMain() {
    const main = document.getElementById('main');
    const r = state.caseId && state.reports[state.caseId];
    if (!state.caseId) return main.replaceChildren(emptyState());
    if (!r) return main.replaceChildren(h('div', { class: 'empty' }, h('p', { class: 'muted' }, 'Loading investigation…')));
    const scroll = window.scrollY;
    const page = { overview, logs: logsPage, traces: tracesPage, analysis: analysisPage, fixes: fixesPage }[state.section] || overview;
    main.replaceChildren(header(r), page(r));
    renderSide();
    window.scrollTo(0, scroll);
  }

  function emptyState() {
    return h('div', { class: 'empty' }, h('h1', null, 'No investigation selected'), h('p', { class: 'muted' }, 'Start one in Claude Code:'), h('pre', null, '/investigate-hosting 10376693 domain management not loading'));
  }

  function header(r) {
    const v = r.verdict;
    const sub = r.subject || {};
    const shopper = shopperOf(r);
    const running = r.status === 'running';
    const others = r.kpis?.otherShoppersAffected || 0;
    const q = r.quickLinks || {};
    const range = sub.window ? `${fmtDay(sub.window.from)} – ${fmtDay(sub.window.to)}` : null;
    const meta = [shopper && h('span', null, `Shopper ${shopper}`, copyBtn(shopper, 'Shopper ID')), sub.environment && envLabel(sub.environment), range].filter(Boolean);
    const slack = r.slackMessage;
    return h(
      'header',
      { class: 'head' },
      h('div', { class: 'crumbs' }, h('a', { href: '#/' }, icon('back', 14), 'Investigations'), h('span', null, '/'), h('span', { class: 'mono' }, r.id)),
      h(
        'div',
        { class: 'head-row' },
        h('div', null, h('h1', null, caseTitle(r)), h('div', { class: 'meta' }, ...meta.flatMap((m, i) => (i ? [h('span', { class: 'sep' }, '·'), m] : [m])))),
        h(
          'div',
          { class: 'actions' },
          linkBtn('key', 'Entitlements', q.entitlements || 'https://fulfillment-ui-int.cp.api.prod.godaddy.com/entitlements'),
          linkBtn('user', 'Impersonate', q.impersonate || 'https://ctk.int.godaddy.com/'),
          linkBtn('replay', 'FullStory', r.sessions?.[0]?.url),
          slack && h('button', { class: 'btn primary', onclick: () => copySlack(slack) }, icon('chat'), 'Copy Slack update')
        )
      ),
      h(
        'div',
        { class: 'chips' },
        running && h('span', { class: 'chip live' }, h('span', { class: 'dot live' }), 'Investigating'),
        v?.confidence && h('span', { class: `chip ${v.confidence === 'confirmed' ? 'fail' : 'warn'}` }, icon('alert', 13), titleCase(v.confidence)),
        v?.severity && h('span', { class: 'chip' }, `${titleCase(v.severity)} severity`),
        (v?.scope || others > 0) && h('span', { class: 'chip' }, icon('users', 13), others > 0 ? `${others + 1} shoppers affected` : v.scope)
      )
    );
  }

  function rootCause(r) {
    const v = r.verdict;
    const widget = widgetName(r);
    if (!v) {
      const phases = r.phases || [];
      const done = phases.filter((p) => ['done', 'skipped'].includes(p.status)).length;
      return h(
        'section',
        { class: 'card cause pending' },
        h('div', { class: 'cause-icon' }, icon('sparkle', 20)),
        h(
          'div',
          { class: 'cause-body' },
          h('div', { class: 'label' }, 'Root cause'),
          h('h2', null, r.status === 'running' ? 'Analysing logs, sessions and code…' : 'No verdict recorded'),
          h('div', { class: 'progress' }, h('span', { style: `width:${Math.round((done / Math.max(phases.length, 1)) * 100)}%` })),
          h('div', { class: 'phase-list' }, phases.map((p) => h('span', { class: `phase ${p.status}` }, icon(p.status === 'done' ? 'check' : p.status === 'failed' ? 'x' : 'minus', 12), p.label)))
        )
      );
    }
    const sub = rcaLines(v)[1] || '';
    return h(
      'section',
      { class: `card cause tone-${sevTone[v.severity] || 'warn'}` },
      h('div', { class: 'cause-icon' }, icon(v.severity === 'none' ? 'check' : 'alert', 20)),
      h('div', { class: 'cause-body' }, h('div', { class: 'label' }, 'Root cause'), h('h2', null, v.keyReason || v.headline), sub && h('p', null, sub)),
      widget && h('div', { class: 'cause-side' }, icon('code', 20), h('div', { class: 'label' }, 'Affected feature'), h('span', { class: 'tag' }, widget))
    );
  }

  function overview(r) {
    return h('div', { class: 'grid' }, h('div', { class: 'col' }, rootCause(r), flow(r), serviceList(r)), h('div', { class: 'col' }, impact(r), nextSteps(r), summary(r), serverCard(r)));
  }

  const GLYPH = { saw: 'alert', ok: 'check', pass: 'check', fail: 'x', warn: 'alert', unknown: 'minus' };
  const ORDER = ['fail', 'warn', 'saw', 'pass', 'ok', 'unknown'];
  /** Where clicking a layer goes: its log lines, or the analysis for layers without logs. */
  const openLayer = (id) => (['api', 'agent', 'bff'].includes(id) ? go('logs', { logLayer: id }) : id === 'cpanel' ? go('traces') : go('analysis', { atab: 'layers' }));

  function flow(r) {
    return h(
      'section',
      { class: 'block' },
      h('h3', null, 'Request flow'),
      h(
        'div',
        { class: 'flow' },
        services(r).flatMap((x, i) => [
          i ? h('span', { class: 'flow-arrow' }, icon('arrow', 14)) : null,
          h('button', { class: `node ${x.status}`, title: x.note, onclick: () => openLayer(x.id) }, icon(x.icon, 14), x.label, h('span', { class: 'node-status' }, icon(GLYPH[x.status], 11, 3))),
        ])
      )
    );
  }

  function serviceList(r) {
    const rows = services(r).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
    return h(
      'section',
      { class: 'block' },
      h('h3', null, 'Services'),
      h(
        'div',
        { class: 'card list' },
        rows.map((x) =>
          h(
            'button',
            { class: 'row', onclick: () => openLayer(x.id), title: ['api', 'agent', 'bff'].includes(x.id) ? 'Show failing logs' : x.id === 'cpanel' ? 'Show traces' : 'Show what the customer saw' },
            h('span', { class: 'row-icon' }, icon(x.icon, 16)),
            h('span', { class: 'row-name' }, x.label),
            h('span', { class: `pill ${x.status}` }, PILL[x.status]),
            h('span', { class: 'row-note' }, x.note),
            h('span', { class: 'chev' }, icon('chev', 14))
          )
        )
      )
    );
  }

  // ------------------------------------------------------------------ logs

  /** The failing rows gather pulled for a failure group, as one log stream across layers. */
  function logLines(r, g) {
    const qs = queriesOf(r);
    const ms = (us) => (us == null ? null : `${Math.round(us / 1000)} ms`);
    const lines = [];
    for (const q of (g.queries || []).map((id) => qs[id]).filter((x) => x?.rows)) {
      const name = queryName(q);
      for (const row of q.rows) {
        const base = { t: row['@timestamp'], trace: row['trace.id'], query: q };
        if (name === 'API requests') lines.push({ ...base, layer: 'api', status: row.status, text: `${row.method} ${row.path}`, extra: row.latency_ms != null ? `${row.latency_ms} ms` : null, req: row.request_id });
        else if (name === 'API errors') lines.push({ ...base, layer: 'api', status: row.level, text: row.msg, req: row.request_id });
        else if (name === 'Agent spans') {
          if (!row['destination.address'] && !row['http.response.status_code']) continue;
          lines.push({ ...base, layer: 'agent', status: row['http.response.status_code'], text: `${row['span.name']} → ${String(row['destination.address'] || '').split('.')[0]}` });
        } else if (name === 'BFF requests') lines.push({ ...base, layer: 'bff', status: row['http.response.status_code'], text: row['transaction.name'], extra: ms(row['transaction.duration.us']) });
        else lines.push({ ...base, layer: 'bff', status: 'ERROR', text: row['error.grouping_name'] || row['error.exception.type'] });
      }
    }
    return lines.sort((a, b) => String(b.t).localeCompare(String(a.t)));
  }

  const statusCls = (st) => (/^\d/.test(String(st)) ? `c${String(st)[0]}` : st === 'ERROR' ? 'c5' : st === 'WARN' ? 'c4' : 'c0');
  const fmtStamp = (t) => (t ? `${fmtDay(t)} ${new Date(t).toISOString().slice(11, 19)}` : '');
  const LAYER_NAME = { api: 'API', agent: 'Agent', bff: 'BFF' };

  function logsPage(r) {
    const groups = failuresOf(r);
    if (!groups.length) return h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No failing requests for this shopper in the window.'));
    if (!r.queries?.some((q) => q.rows)) return h('div', { class: 'card' }, h('p', { class: 'muted' }, 'This case was gathered before log lines were stored. Re-run the investigation to see them here.'));
    const all = groups.map((g) => ({ g, lines: logLines(r, g) }));
    const count = (layer) => all.reduce((n, x) => n + x.lines.filter((l) => layer === 'all' || l.layer === layer).length, 0);
    const chip = (id, label) => h('button', { class: 'filter', 'aria-pressed': String(state.logLayer === id), onclick: rerender({ logLayer: id }) }, label, h('span', { class: 'count' }, count(id)));
    return h(
      'div',
      { class: 'stack' },
      h('div', { class: 'filters' }, chip('all', 'All'), chip('api', 'hosting-api'), chip('agent', 'hosting-agent'), chip('bff', 'BFF')),
      all.map(({ g, lines }, gi) => {
        const shown = lines.filter((l) => state.logLayer === 'all' || l.layer === state.logLayer);
        if (!shown.length) return null;
        const primary = (r.queries || []).find((q) => q.id === g.queries?.[0]);
        const limit = state.logAll[gi] ? shown.length : 12;
        return h(
          'section',
          { class: 'card logs' },
          h(
            'div',
            { class: 'group-head' },
            h('span', { class: 'mono strong' }, g.operation),
            h('span', { class: 'pill fail' }, statusText(g.statuses)),
            h('span', { class: 'muted small' }, fmtRange(g.first, g.last)),
            h('span', { class: 'grow' }),
            primary && h('a', { class: 'btn small', href: primary.url, ...ext, title: primary.esql }, icon('ext', 12), 'Open in Kibana'),
            primary && copyBtn(primary.esql, 'ES|QL query')
          ),
          h(
            'div',
            { class: 'log-table', role: 'table' },
            shown.slice(0, limit).map((l) =>
              h(
                'div',
                { class: 'log-row', role: 'row' },
                h('span', { class: 'log-t mono' }, fmtStamp(l.t)),
                h('span', { class: `layer ${l.layer}` }, LAYER_NAME[l.layer]),
                h('span', { class: `code ${statusCls(l.status)}` }, l.status ?? '–'),
                h('span', { class: 'log-text mono', title: l.text }, l.text, l.extra ? h('span', { class: 'muted' }, ` · ${l.extra}`) : null),
                h('span', { class: 'log-ids' }, l.trace && copyBtn(l.trace, 'Trace ID'), l.trace && apmLink(r, l.trace) && h('a', { class: 'icon-btn', href: apmLink(r, l.trace), ...ext, title: 'Open trace in APM' }, icon('apm', 13)))
              )
            )
          ),
          shown.length > limit && h('button', { class: 'more', onclick: () => ((state.logAll[gi] = true), renderMain()) }, `Show all ${shown.length} lines`)
        );
      })
    );
  }

  // ---------------------------------------------------------------- traces

  function tracesPage(r) {
    return tracesTab(r);
  }

  function tracesTab(r) {
    const groups = failuresOf(r);
    if (!groups.length) return h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No failing requests.'));
    const hop = (layer, what, status, detail) => h('div', { class: 'hop' }, h('span', { class: `layer ${layer}` }, layer === 'agent' ? 'Agent' : layer.toUpperCase()), h('span', { class: 'mono' }, what), status != null && h('span', { class: `code c${String(status)[0]}` }, status), detail && h('span', { class: 'muted' }, detail));
    return h(
      'div',
      { class: 'stack' },
      groups.map((g) =>
        h(
          'div',
          { class: 'card group' },
          h('div', { class: 'group-head' }, h('span', { class: 'strong' }, `${g.count}× ${titleCase(g.tool || '') || 'request'}`), h('span', { class: 'muted small' }, fmtRange(g.first, g.last))),
          g.bff && hop('bff', g.bff.action, g.bff.status, g.bff.error),
          g.layer === 'api' && hop('api', g.operation, Object.keys(g.statuses)[0], g.apiError),
          g.agent && hop('agent', `${g.agent.span} · ${String(g.agent.server || '').split('.')[0]}`, g.agent.status, null),
          h(
            'div',
            { class: 'ids' },
            g.traceId && h('span', null, 'trace ', h('span', { class: 'mono' }, `${g.traceId.slice(0, 12)}…`), copyBtn(g.traceId, 'Trace ID')),
            g.requestId && h('span', null, 'request_id ', h('span', { class: 'mono' }, `${g.requestId.slice(0, 8)}…`), copyBtn(g.requestId, 'Request ID')),
            linkBtn('apm', 'APM trace', apmLink(r, g.traceId), 'btn small')
          )
        )
      )
    );
  }

  // -------------------------------------------------------------- analysis

  const QUERY_WHY = {
    'API requests': 'The failing calls: time, path, status and request ID.',
    'API errors': 'What hosting-api logged for those calls: the error text and code.',
    'Agent spans': "hosting-api's calls to hosting-agent: which server answered, with what status.",
    'BFF requests': 'What the widget got back from the BFF for the same action.',
    'BFF errors': "The BFF's error message, closest to what the customer saw.",
  };
  const tally = (xs) => Object.entries(xs.filter((x) => x != null && x !== '').reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  /** The headline of a query's rows: the status codes and the most common message, so it's clear what opening it shows. */
  function queryInsight(q) {
    const rows = q.rows || [];
    if (!rows.length) return null;
    const codes = (key) => tally(rows.map((x) => x[key])).map(([c, n]) => `${c} ×${n}`).join(' · ');
    const topText = (key) => {
      const [t, n] = tally(rows.map((x) => String(x[key] ?? '').replace(/request_id=\S+/g, '').replace(/\s+\)/, ')').trim()))[0] || [];
      return t ? `“${t.length > 90 ? `${t.slice(0, 90)}…` : t}”${n > 1 ? ` ×${n}` : ''}` : null;
    };
    const avg = (key, div = 1) => {
      const xs = rows.map((x) => x[key]).filter((x) => typeof x === 'number');
      return xs.length ? `avg ${Math.round(xs.reduce((a, b) => a + b, 0) / xs.length / div)} ms` : null;
    };
    const name = queryName(q);
    if (name === 'API requests') return [codes('status'), avg('latency_ms')].filter(Boolean).join(' · ');
    if (name === 'API errors') return topText('msg');
    if (name === 'Agent spans') {
      const [t, n] = tally(rows.filter((x) => x['destination.address'] || x['http.response.status_code']).map((x) => `${x['span.name']} → ${x['http.response.status_code'] ?? '?'} on ${String(x['destination.address'] || '?').split('.')[0]}`))[0] || [];
      return t ? `${t}${n > 1 ? ` ×${n}` : ''}` : null;
    }
    if (name === 'BFF requests') return [codes('http.response.status_code'), avg('transaction.duration.us', 1000)].filter(Boolean).join(' · ');
    return topText('error.grouping_name');
  }

  const queryRow = (q) =>
    h(
      'div',
      { class: 'qcard' },
      h('span', { class: `layer ${q.layer}` }, LAYER_NAME[q.layer] || q.layer),
      h(
        'div',
        { class: 'qbody' },
        h('div', { class: 'qtitle' }, h('span', { class: 'strong' }, queryName(q)), h('span', { class: 'muted small' }, `${q.hits} matching ${q.hits === 1 ? 'line' : 'lines'}`)),
        queryInsight(q) && h('div', { class: 'qinsight mono' }, queryInsight(q)),
        QUERY_WHY[queryName(q)] && h('div', { class: 'muted small' }, QUERY_WHY[queryName(q)])
      ),
      h('div', { class: 'qactions' }, h('a', { class: 'btn small', href: q.url, ...ext, title: 'Opens Kibana Discover on exactly these rows, ±15 min around them' }, icon('ext', 12), 'Open in Kibana'), copyBtn(q.esql, 'ES|QL query'))
    );

  const ATABS = [
    ['summary', 'Summary'],
    ['layers', 'Layers'],
    ['timeline', 'Timeline'],
    ['ruled', 'Ruled out'],
    ['queries', 'Queries'],
  ];
  const LAYER_ORDER = [
    ['ui', 'UI (FullStory)', 'replay'],
    ['bff', 'BFF', 'layers'],
    ['api', 'hosting-api', 'code'],
    ['agent', 'hosting-agent', 'box'],
  ];
  const LAYER_PILL = { failing: ['fail', 'Failing'], 'passed-through': ['saw', 'Passed through'], ok: ['ok', 'Healthy'], unknown: ['unknown', 'No data'] };

  function analysisPage(r) {
    const tab = ATABS.some(([id]) => id === state.atab) ? state.atab : 'summary';
    const count = { layers: Object.keys(r.analysis?.layers || {}).length, timeline: timelineOf(r).length, ruled: (r.analysis?.ruledOut || []).length, queries: (r.queries || []).length };
    const body = { summary: analysisSummary, layers: analysisLayers, timeline: analysisTimeline, ruled: analysisRuled, queries: analysisQueries }[tab];
    return h(
      'section',
      { class: 'block' },
      h('div', { class: 'tabs', role: 'tablist' }, ATABS.map(([id, label]) => h('button', { role: 'tab', class: 'tab', 'aria-selected': String(tab === id), onclick: rerender({ atab: id }) }, label, count[id] ? h('span', { class: 'count' }, count[id]) : null))),
      body(r)
    );
  }

  const queryChips = (r, ids) => {
    const qs = queriesOf(r);
    const list = (ids || []).map((id) => qs[id]).filter(Boolean);
    return list.length ? h('div', { class: 'qlist inline' }, list.map(queryRow)) : null;
  };

  function analysisSummary(r) {
    const v = r.verdict;
    const findings = r.findings || [];
    return h(
      'div',
      { class: 'stack' },
      v &&
        h(
          'section',
          { class: 'card' },
          h('h3', null, icon('sparkle', 14), 'Root cause analysis'),
          h('ol', { class: 'rca' }, rcaLines(v).map((l) => h('li', null, l))),
          (v.evidence || []).length ? h('div', { class: 'label', style: 'margin-top:14px' }, 'Evidence') : null,
          (v.evidence || []).map((e) => h('div', { class: 'evidence' }, h('span', { class: 'ev-dot' }), h('div', null, h('div', null, e.text), queryChips(r, e.queries))))
        ),
      findings.length &&
        h(
          'section',
          { class: 'card' },
          h('h3', null, 'Findings'),
          h(
            'div',
            { class: 'findings' },
            findings.map((f, i) =>
              h(
                'details',
                { class: 'finding', open: i === 0 ? '' : null },
                h('summary', null, h('span', { class: `pill ${f.confidence === 'confirmed' ? 'fail' : 'warn'}` }, titleCase(f.confidence || 'suspected')), h('span', { class: 'finding-title' }, f.title), h('span', { class: 'muted small' }, [...new Set((f.evidence || []).map((e) => e.source))].join(' · '))),
                f.detail && h('div', { class: 'fpart' }, h('div', { class: 'label' }, 'What happened'), h('p', null, f.detail)),
                f.why && h('div', { class: 'fpart' }, h('div', { class: 'label' }, 'Why it happens'), h('p', null, f.why)),
                (f.evidence || []).map((e) => h('div', { class: 'small ev-line' }, h('span', { class: 'muted' }, `${e.source}: `), e.text, e.link ? h('a', { href: e.link, ...ext }, ' ↗') : null))
              )
            )
          )
        ),
      r.codeCheck && h('section', { class: 'card codecheck' + (r.codeCheck.needed ? '' : ' off') }, h('div', { class: 'label' }, r.codeCheck.needed ? 'Code checked' : 'Code check not needed'), h('div', { class: 'small' }, r.codeCheck.reason)),
      (r.unknowns || []).length && h('section', { class: 'card' }, h('h3', null, 'Open questions'), h('ul', { class: 'plain' }, r.unknowns.map((u) => h('li', null, typeof u === 'string' ? u : u.text || u.question || JSON.stringify(u)))))
    );
  }

  function analysisLayers(r) {
    const layers = r.analysis?.layers || {};
    return h(
      'div',
      { class: 'stack' },
      LAYER_ORDER.map(([id, label, ic]) => {
        const x = layers[id];
        const [cls, text] = LAYER_PILL[x?.status] || LAYER_PILL.unknown;
        return h(
          'section',
          { class: 'card' },
          h('div', { class: 'card-head' }, h('h3', null, icon(ic, 14), label), h('span', { class: `pill ${cls}` }, text)),
          x ? h('p', { class: 'layer-summary' }, x.summary) : h('p', { class: 'muted small' }, 'No analysis recorded for this layer.'),
          (x?.points || []).map((p) => h('div', { class: 'evidence' }, h('span', { class: 'ev-dot' }), h('div', null, h('div', null, p.text), p.query ? queryChips(r, [p.query]) : null)))
        );
      })
    );
  }

  const timelineOf = (r) => (r.timeline || []).filter((e) => e.severity !== 'info' || ['fullstory', 'code', 'analysis'].includes(e.source)).slice(-50);

  function analysisTimeline(r) {
    const events = timelineOf(r);
    if (!events.length) return h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No notable events.'));
    return h(
      'section',
      { class: 'card' },
      h(
        'ol',
        { class: 'timeline' },
        events.map((e) => h('li', { class: e.severity }, h('span', { class: 'log-t mono' }, fmtStamp(e.t)), h('span', { class: `layer ${e.source}` }, titleCase(e.source)), h('div', null, h('div', { class: 'strong small' }, e.title), e.detail ? h('div', { class: 'muted small' }, e.detail) : null)))
      )
    );
  }

  function analysisRuled(r) {
    const ruled = r.analysis?.ruledOut || [];
    const scope = r.analysis?.scope;
    if (!ruled.length && !scope) return h('div', { class: 'card' }, h('p', { class: 'muted' }, 'The verdict recorded no ruled-out causes.'));
    return h(
      'div',
      { class: 'stack' },
      ruled.length && h('section', { class: 'card' }, h('h3', null, 'Checked and ruled out'), ruled.map((x) => h('div', { class: 'evidence' }, h('span', { class: 'ev-dot ok' }), h('div', null, h('div', { class: 'strong' }, x.hypothesis), h('div', { class: 'small' }, x.why))))),
      scope && h('section', { class: 'card' }, h('h3', null, icon('users', 14), 'Scope'), h('p', null, scope.summary), h('ul', { class: 'plain' }, (scope.points || []).map((p) => h('li', null, p))))
    );
  }

  function analysisQueries(r) {
    const qs = queriesOf(r);
    return h(
      'section',
      { class: 'card' },
      h('p', { class: 'muted small', style: 'margin:0 0 12px' }, 'One group per failing request. Each link opens Kibana on exactly the rows summarised here; open it to see every line, not just the latest 25.'),
      failuresOf(r).map((g) =>
        (g.queries || []).length
          ? h('div', { class: 'qgroup' }, h('div', { class: 'group-head' }, h('span', { class: 'mono small strong' }, g.operation), h('span', { class: 'pill fail' }, statusText(g.statuses)), h('span', { class: 'muted small' }, fmtRange(g.first, g.last))), h('div', { class: 'qlist' }, g.queries.map((id) => qs[id]).filter(Boolean).map(queryRow)))
          : null
      )
    );
  }

  // ----------------------------------------------------------- right column

  function impact(r) {
    const k = r.kpis || {};
    const stat = (n, label, bad) => h('div', { class: 'stat' }, h('div', { class: `n${bad && n ? ' bad' : ''}` }, n ?? '–'), h('div', { class: 'muted small' }, label));
    return h('section', { class: 'card' }, h('h3', null, 'Impact'), h('div', { class: 'stats' }, stat(k.apiFailures, 'API failures', true), stat(k.bffFailures, 'BFF failures'), stat(failuresOf(r).length, 'Failing calls')));
  }

  const doneSteps = (r) => new Set(JSON.parse(localStorage.getItem(`hi-steps-${r.id}`) || '[]'));
  const toggleStep = (r, i) => () => {
    const done = doneSteps(r);
    done.has(i) ? done.delete(i) : done.add(i);
    localStorage.setItem(`hi-steps-${r.id}`, JSON.stringify([...done]));
    renderMain();
  };
  const TYPE = { mitigate: 'Mitigate', fix: 'Fix', investigate: 'Investigate', prevent: 'Prevent' };

  function fixesPage(r) {
    const recs = r.recommendations || [];
    if (!recs.length) return h('div', { class: 'card' }, h('p', { class: 'muted' }, r.status === 'running' ? 'Recommendations appear when the verdict is ready.' : 'The verdict recorded no recommendations.'));
    const done = doneSteps(r);
    const pr = r.pullRequest || r.prCandidate;
    return h(
      'div',
      { class: 'stack' },
      recs.map((x, i) =>
        h(
          'section',
          { class: `card fix${done.has(i) ? ' done' : ''}` },
          h(
            'div',
            { class: 'fix-head' },
            h('button', { class: 'check', 'aria-pressed': String(done.has(i)), 'aria-label': 'Mark done', onclick: toggleStep(r, i) }, done.has(i) ? icon('check', 12, 3) : null),
            h('span', { class: `prio ${String(x.priority || 'P1').toLowerCase()}` }, x.priority || 'P1'),
            x.type && h('span', { class: 'chip' }, TYPE[x.type] || titleCase(x.type)),
            h('h3', null, x.title ?? x),
            x.owner && h('span', { class: 'muted small owner' }, x.owner)
          ),
          x.why && h('p', { class: 'fix-why' }, x.why),
          (x.steps || []).length ? h('ol', { class: 'fix-steps' }, x.steps.map((st) => h('li', null, st))) : null,
          x.verify && h('div', { class: 'fix-verify' }, icon('check', 13), h('span', null, h('span', { class: 'strong' }, 'Verify: '), x.verify))
        )
      ),
      pr && h('section', { class: 'card' }, h('h3', null, icon('github', 14), r.pullRequest ? 'Draft pull request' : 'Possible code change'), r.pullRequest ? h('a', { href: r.pullRequest.url, ...ext }, r.pullRequest.title) : h('div', null, h('div', { class: 'strong' }, `${pr.repo}: ${(pr.files || []).join(', ')}`), h('p', null, pr.change), pr.why && h('p', { class: 'muted small' }, pr.why)))
    );
  }

  function nextSteps(r) {
    const recs = (r.recommendations || []).slice(0, 3);
    if (!recs.length) return null;
    const done = doneSteps(r);
    const toggle = (i) => toggleStep(r, i);
    return h(
      'section',
      { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', null, icon('bolt', 14), 'Next steps'), h('a', { class: 'small', href: `#/case/${encodeURIComponent(r.id)}/fixes` }, 'Details →')),
      h('ul', { class: 'steps' }, recs.map((x, i) => h('li', { class: done.has(i) ? 'done' : null }, h('button', { class: 'check', 'aria-pressed': String(done.has(i)), 'aria-label': 'Mark done', onclick: toggle(i) }, done.has(i) ? icon('check', 12, 3) : null), h('div', null, h('div', null, x.title ?? x), h('div', { class: 'muted small' }, [x.priority, x.owner].filter(Boolean).join(' · '))))))
    );
  }

  function summary(r) {
    const v = r.verdict;
    if (!v) return null;
    const lines = rcaLines(v);
    return h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, icon('sparkle', 14), 'AI summary'), copyBtn(lines.join(' '), 'Summary')), lines.map((l) => h('p', { class: 'summary-line' }, l)));
  }

  function serverCard(r) {
    const sv = serverOf(r);
    const q = r.quickLinks || {};
    if (!sv) return null;
    return h(
      'section',
      { class: 'card' },
      h('h3', null, icon('server', 14), 'Server'),
      sv && h('div', { class: 'server' }, h('span', { class: 'mono' }, sv.short || sv.host), copyBtn(sv.host, 'Hostname')),
      sv && h('div', { class: 'muted small' }, [sv.datacenter, sv.environment, sv.failures != null && `${sv.failures}/${sv.calls} calls failed`].filter(Boolean).join(' · ')),
      h('div', { class: 'links col' }, linkBtn('apm', 'Latest failing trace (APM)', q.apmTrace, 'link'), linkBtn('gauge', 'Agent health (Grafana)', q.agentHealth, 'link'))
    );
  }

  // ---------------------------------------------------------------- boot

  route();
  loadScript('data/focus.js');
  loadScript('data/index.js');
  setInterval(poll, POLL_MS);
})();
