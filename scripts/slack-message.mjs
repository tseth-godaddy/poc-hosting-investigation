// Builds the Slack update from the verdict and the links gather verified, so every update has the same shape
// and every link is one that returned the failing rows: details → issue → root cause → evidence → next step → links.

const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const time = (t) => new Date(t).toISOString().slice(11, 16);
const range = (a, b) => (!a ? null : day(a) === day(b ?? a) ? `${day(a)} ${time(a)}–${time(b ?? a)} UTC` : `${day(a)} ${time(a)} – ${day(b)} ${time(b)} UTC`);
const titleCase = (s) => String(s ?? '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const link = (url, label) => (url ? `<${url}|${label}>` : null);
const clean = (s) => String(s ?? '').replace(/[<>]/g, '').trim();

export function slackUpdate(r) {
  const v = r.verdict;
  if (!v) return null;
  const f = r.failures?.[0];
  const queries = Object.fromEntries((r.queries ?? []).map((q) => [q.id, q]));
  const ofLayer = (layer) => (f?.queries ?? []).map((id) => queries[id]).find((q) => q?.layer === layer);
  const sub = r.subject ?? {};
  const env = /^prod/i.test(sub.environment ?? '') ? 'Prod' : sub.environment ? 'Non-prod' : null;
  const widget = v.widget || titleCase(f?.tool) || null;
  const statuses = f ? Object.entries(f.statuses).map(([c, n]) => `${n}× ${c}`).join(', ') : null;
  const others = r.kpis?.otherShoppersAffected ?? 0;
  const server = r.server ? `\`${r.server.short || r.server.host}\`${r.server.datacenter ? ` (${r.server.datacenter})` : ''}` : null;
  const rca = (Array.isArray(v.rca) ? v.rca : []).slice(0, 3);
  const evidence = (v.evidence ?? []).slice(0, 2).map((e) => {
    const q = (e.queries ?? []).map((id) => queries[id]).find(Boolean);
    return `• ${clean(e.text)}${q?.url ? ` (${link(q.url, 'Kibana')})` : ''}`;
  });
  const ids = [f?.traceId && `trace \`${f.traceId}\``, f?.requestId && `request_id \`${f.requestId}\``].filter(Boolean).join(' · ');
  const next = (r.recommendations ?? []).slice(0, 2).map((x) => `• *${x.priority ?? 'P1'}* ${clean(x.title ?? x)}${x.owner ? ` (${clean(x.owner)})` : ''}`);
  const links = [
    link(ofLayer('api')?.url ?? r.quickLinks?.apiLogs, 'hosting-api logs'),
    link(ofLayer('bff')?.url ?? r.quickLinks?.bffLogs, 'BFF logs'),
    link(r.quickLinks?.apmTrace, 'APM trace'),
    link(r.sessions?.[0]?.url, 'FullStory session'),
  ].filter(Boolean);

  const L = [];
  L.push(`*${clean(v.title || v.keyReason)}*`, `_${titleCase(v.severity)} severity · ${v.confidence === 'confirmed' ? 'Confirmed' : 'Suspected'}_`, '');
  L.push('*Details*');
  if (widget) L.push(`• Widget: ${widget}`);
  L.push(`• Shopper \`${r.subject?.shopperId ?? '?'}\`${sub.accounts?.[0]?.id ? ` · account \`${sub.accounts[0].id}\`` : ''}${env ? ` · ${env}` : ''}`);
  L.push(`• ${[f && `\`${f.operation}\``, statuses, range(f?.first, f?.last)].filter(Boolean).join(' · ') || 'No failing requests in the window'}`);
  if (server || others) L.push(`• ${[server && `Server ${server}`, others ? `${others} other shopper${others > 1 ? 's' : ''} affected` : 'Only this shopper'].filter(Boolean).join(' · ')}`);
  L.push('', '*Issue*', clean(v.customerImpact || v.title), '');
  L.push(`*Root cause*: ${clean(v.keyReason)}`, ...rca.map((x, i) => `${i + 1}. ${clean(x)}`), '');
  if (evidence.length || ids) L.push('*Evidence*', ...evidence, ...(ids ? [`• ${ids}`] : []), '');
  if (next.length) L.push('*Next step*', ...next, '');
  if (links.length) L.push(`*Links*: ${links.join(' · ')}`);
  return L.join('\n').trim();
}
