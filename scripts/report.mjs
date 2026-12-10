#!/usr/bin/env node
// Updates a case on the local dashboard. Each write refreshes the open page within a few seconds.
//
//   node scripts/report.mjs merge  <caseId> [file.json …]   merge agent patches; no files = every unmerged patch-*.json in the case
//   node scripts/report.mjs finish <caseId> [file.json] [--failed] [--no-open]   merge the final patch, mark complete, open the dashboard
//   node scripts/report.mjs phase  <caseId> <phaseId> <pending|running|done|skipped|failed> ["note"]
//   node scripts/report.mjs open   [caseId]                  open the dashboard in the default browser
//   node scripts/report.mjs url    [caseId]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { PHASES, caseDir, dashboardUrl, openDashboard, readReport, rebuildIndex, saveReport } from './lib.mjs';
import { slackUpdate } from './slack-message.mjs';

const [cmd, id, ...rest] = process.argv.slice(2);
const die = (msg) => {
  console.error(msg);
  process.exit(2);
};

// Agent patches append to lists; a patch with "replace": ["findings", …] overwrites those lists instead.
const MERGEABLE = ['verdict', 'recommendations', 'slackMessage', 'pullRequest', 'prCandidate', 'history', 'services'];
const APPENDABLE = ['findings', 'unknowns', 'timeline', 'links', 'sessions', 'codeRefs'];
const ANALYSIS = ['bff', 'api', 'fullstory', 'code'];
const now = () => new Date().toISOString();

const setPhase = (r, phaseId, status, note) => {
  r.phases = PHASES.map((def) => r.phases.find((x) => x.id === def.id) ?? { ...def, status: 'pending', note: null });
  const p = r.phases.find((x) => x.id === phaseId);
  Object.assign(p, { status, note: note ?? p.note, [status === 'running' ? 'startedAt' : 'finishedAt']: now() });
  return p;
};

/** Applies one patch file to the report in memory and returns a one-line summary. */
const applyPatch = (r, file) => {
  const patch = JSON.parse(readFileSync(file, 'utf8'));
  const { replace = [], followUp, ...all } = patch;
  const known = (k) => MERGEABLE.includes(k) || APPENDABLE.includes(k) || ['lanes', 'agentNotes', 'analysis'].includes(k);
  const ignored = Object.keys(all).filter((k) => !known(k));
  const fields = Object.fromEntries(Object.entries(all).filter(([k]) => known(k)));
  for (const k of MERGEABLE) if (k in fields) r[k] = fields[k];
  for (const k of APPENDABLE) {
    if (!fields[k]) continue;
    r[k] = replace.includes(k) ? fields[k] : [...(r[k] ?? []), ...fields[k]];
  }
  if (fields.unknowns) r.unknowns = [...new Set(r.unknowns)];
  if (fields.agentNotes) r.agentNotes = { ...r.agentNotes, ...fields.agentNotes };
  if (fields.analysis) r.analysis = { ...r.analysis, ...fields.analysis, layers: { ...r.analysis?.layers, ...fields.analysis.layers } };
  if (fields.lanes?.fullstory) r.lanes = { ...r.lanes, fullstory: fields.lanes.fullstory };
  const phaseId = path.basename(file).match(/^patch-([a-z]+)\.json$/)?.[1];
  const phase = r.phases.find((p) => p.id === phaseId);
  if (phase && phase.status !== 'done' && phase.status !== 'skipped') {
    setPhase(r, phaseId, 'done', fields.agentNotes?.[phaseId]?.slice(0, 90));
  }
  r.merged = [...new Set([...(r.merged ?? []), path.basename(file)])];
  const asks = followUp?.length ? ` · ${followUp.length} followUp (run in main context)` : '';
  const skipped = ignored.length ? ` · ignored: ${ignored.join(', ')}` : '';
  return `${path.basename(file)}: ${Object.keys(fields).join(', ')}${asks}${skipped}`;
};

if (cmd === 'phase') {
  const [phaseId, status, note] = rest;
  if (!PHASES.some((p) => p.id === phaseId)) die(`unknown phase "${phaseId}" (${PHASES.map((p) => p.id).join(', ')})`);
  if (!['pending', 'running', 'done', 'skipped', 'failed'].includes(status)) die(`unknown status "${status}"`);
  const r = readReport(id);
  setPhase(r, phaseId, status, note);
  saveReport(r);
  console.log(`${phaseId}: ${status}`);
} else if (cmd === 'merge') {
  const r = readReport(id);
  const dir = caseDir(id);
  const files = rest.length
    ? rest
    : readdirSync(dir)
        .filter((f) => /^patch-[a-z]+\.json$/.test(f) && f !== 'patch-final.json' && !(r.merged ?? []).includes(f))
        .map((f) => path.join(dir, f));
  if (!files.length) die('nothing to merge');
  const lines = files.map((f) => applyPatch(r, f));
  r.timeline?.sort((a, b) => String(a.t).localeCompare(String(b.t)));
  const pending = r.phases.filter((p) => ANALYSIS.includes(p.id) && p.status === 'running').map((p) => p.id);
  if (!pending.length && r.phases.find((p) => p.id === 'correlate')?.status === 'pending') setPhase(r, 'correlate', 'running', 'Lining up the evidence');
  saveReport(r);
  console.log([...lines, pending.length ? `still running: ${pending.join(', ')}` : 'all analysis phases merged'].join('\n'));
} else if (cmd === 'finish') {
  const r = readReport(id);
  const failed = rest.includes('--failed') || rest[0] === 'failed';
  const file = rest.find((a) => a.endsWith('.json')) ?? (existsSync(path.join(caseDir(id), 'patch-final.json')) ? path.join(caseDir(id), 'patch-final.json') : null);
  if (file) console.log(applyPatch(r, file));
  r.timeline?.sort((a, b) => String(a.t).localeCompare(String(b.t)));
  const closing = { correlate: r.verdict?.keyReason, report: 'Verdict ready' };
  for (const p of r.phases) if (p.status === 'running' || p.status === 'pending') setPhase(r, p.id, failed ? 'failed' : 'done', failed ? undefined : closing[p.id]);
  r.slackMessage = slackUpdate(r) ?? r.slackMessage;
  r.status = failed ? 'failed' : 'complete';
  r.completedAt = now();
  saveReport(r);
  console.log(rest.includes('--no-open') ? dashboardUrl(id) : await openDashboard(id));
} else if (cmd === 'open') {
  rebuildIndex();
  console.log(await openDashboard(id));
} else if (cmd === 'url') {
  console.log(dashboardUrl(id));
} else {
  die('usage: report.mjs <merge|finish|phase|open|url> ...');
}
