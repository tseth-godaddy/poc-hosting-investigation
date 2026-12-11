#!/usr/bin/env node
// One-time, idempotent setup and health check. Never prints key values.
//   node scripts/setup.mjs            check everything, register the skill, add the FullStory MCP if missing,
//                                     and pre-approve the skill's own commands in ~/.claude/settings.json
//   node scripts/setup.mjs --check    check only, change nothing
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DASHBOARD_DIR, ENVIRONMENTS, ROOT, config, configuredEnvs, search } from './lib.mjs';

const CHECK_ONLY = process.argv.includes('--check');
const FULLSTORY_MCP = 'https://api.fullstory.com/mcp/fullstory';
const SKILL_LINK = path.join(os.homedir(), '.claude', 'skills', 'investigate-hosting');

const results = [];
const report = (ok, name, detail) => results.push({ ok, name, detail });

const { env } = config();

// ----------------------------------------------------------------- .env
const usable = configuredEnvs();
report(usable.length > 0, '.env', usable.length ? `Kibana keys set for: ${usable.join(', ')}` : `no environment has both Kibana keys in ${path.join(ROOT, '.env')}`);
for (const name of Object.keys(ENVIRONMENTS).filter((n) => !usable.includes(n))) {
  const p = ENVIRONMENTS[name].prefix;
  report(true, `${name} Kibana`, `skipped: set ${p}BFF_KIBANA_API_KEY and ${p}HOSTING_API_KIBANA_API_KEY to enable`);
}

// --------------------------------------------------------------- Kibana
for (const [cluster, idx] of usable.flatMap((name) => {
  const c = config(name);
  return [
    [c.clusters.bff, c.index.bffTraces],
    [c.clusters.api, c.index.apiLogs],
  ];
})) {
  try {
    const res = await search(cluster, idx, { size: 0, track_total_hits: false, query: { range: { '@timestamp': { gte: 'now-1h' } } } });
    report(true, cluster.name, `read-only search OK (${res.took ?? '?'} ms on ${idx})`);
  } catch (e) {
    report(false, cluster.name, String(e.message).slice(0, 160));
  }
}

// ------------------------------------------------------- FullStory MCP
let mcpList = '';
try {
  mcpList = execFileSync('claude', ['mcp', 'list'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
} catch (e) {
  mcpList = String(e.stdout || '');
}
const fsLine = mcpList.split('\n').find((l) => /^fullstory\b|^plugin:fullstory/i.test(l.trim()));
if (fsLine) {
  report(/Connected/.test(fsLine), 'FullStory MCP', /Connected/.test(fsLine) ? 'connected in Claude Code' : `registered but not connected: ${fsLine.replace(/Bearer\s+\S+/g, 'Bearer ***').trim()}`);
} else if (CHECK_ONLY) {
  report(false, 'FullStory MCP', 'not registered in Claude Code (run without --check to add it)');
} else if (!env.FULLSTORY_API_KEY) {
  report(false, 'FullStory MCP', 'FULLSTORY_API_KEY is empty in .env. Add it, or run: claude plugin marketplace add fullstorydev/fullstory-skills && claude plugin install fullstory@fullstory');
} else {
  try {
    execFileSync(
      'claude',
      ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'fullstory', FULLSTORY_MCP, '--header', `Authorization: Bearer ${env.FULLSTORY_API_KEY}`],
      { stdio: 'ignore', timeout: 60000 }
    );
    report(true, 'FullStory MCP', 'added to Claude Code (user scope). Restart Claude Code sessions to load it');
  } catch {
    report(false, 'FullStory MCP', 'claude mcp add failed. Run it manually, see README');
  }
}

const atlassian = mcpList.split('\n').find((l) => /^atlassian\b/.test(l.trim()));
if (atlassian && /\/v1\/sse/.test(atlassian)) {
  report(null, 'Atlassian MCP', 'uses the deprecated v1 SSE endpoint. Optional: claude mcp remove atlassian && claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp');
}

// ---------------------------------------------------------------- skill
const linked = (() => {
  try {
    return lstatSync(SKILL_LINK).isSymbolicLink() && path.resolve(path.dirname(SKILL_LINK), readlinkSync(SKILL_LINK)) === ROOT;
  } catch {
    return false;
  }
})();
if (linked) report(true, 'Skill', `/investigate-hosting → ${ROOT}`);
else if (existsSync(SKILL_LINK)) report(false, 'Skill', `${SKILL_LINK} exists and is not a link to this repo; leaving it alone`);
else if (CHECK_ONLY) report(false, 'Skill', 'not registered (run without --check)');
else {
  mkdirSync(path.dirname(SKILL_LINK), { recursive: true });
  symlinkSync(ROOT, SKILL_LINK);
  report(true, 'Skill', `registered /investigate-hosting → ${ROOT}`);
}

// ---------------------------------------------------------- permissions
// Subagents don't inherit the skill's allowed-tools, so the same narrow rules go into the user settings.
// slack.mjs is left out on purpose: posting needs a yes. build_segment only builds an unsaved definition.
const FULLSTORY_READ = ['build_segment', 'review-summary', 'review-open', 'review-zoom', 'review-snapshot', 'review-close', 'get_session_events', 'get_user_details', 'get_sessions', 'list_orgs'];
const SCRIPTS = ['gather', 'report', 'es-read', 'catalog', 'code', 'setup'];
/** Claude Code path syntax: ~/… under the home directory, //… for other absolute paths. */
const rulePath = (p) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : `/${p}`);
const RULES = [
  // Both the wildcard form and the literal paths the skill runs from, so either way of invoking matches.
  ...SCRIPTS.map((s) => `Bash(node */scripts/${s}.mjs *)`),
  ...[SKILL_LINK, ROOT].flatMap((dir) => SCRIPTS.map((s) => `Bash(node ${dir}/scripts/${s}.mjs *)`)),
  // Cases: gather and report write them, the agents read the digest and write their patch files.
  ...['Read', 'Write', 'Edit'].map((t) => `${t}(${rulePath(DASHBOARD_DIR)}/**)`),
  // The phase instructions and references the agents read.
  `Read(${rulePath(SKILL_LINK)}/**)`,
  `Read(${rulePath(ROOT)}/**)`,
  // Code agent: scripts/code.mjs reads main locally; GitHub covers repos that aren't cloned.
  'mcp__github__get_file_contents',
  'mcp__github__search_code',
  'mcp__github__list_commits',
  ...FULLSTORY_READ.flatMap((t) => [`mcp__fullstory__${t}`, `mcp__plugin_fullstory_fullstory__${t}`]),
];
const SETTINGS = path.join(os.homedir(), '.claude', 'settings.json');
const settings = existsSync(SETTINGS) ? JSON.parse(readFileSync(SETTINGS, 'utf8')) : {};
const missing = RULES.filter((r) => !(settings.permissions?.allow ?? []).includes(r));
const dirsMissing = !(settings.permissions?.additionalDirectories ?? []).includes(DASHBOARD_DIR);
if (!missing.length && !dirsMissing) report(true, 'Permissions', 'skill commands pre-approved in ~/.claude/settings.json');
else if (CHECK_ONLY) report(false, 'Permissions', `${missing.length} rule(s)${dirsMissing ? ' and the cases directory' : ''} missing; Claude Code will ask for every step (run without --check)`);
else {
  if (existsSync(SETTINGS)) copyFileSync(SETTINGS, `${SETTINGS}.bak`);
  settings.permissions = {
    ...settings.permissions,
    allow: [...(settings.permissions?.allow ?? []), ...missing],
    additionalDirectories: [...new Set([...(settings.permissions?.additionalDirectories ?? []), DASHBOARD_DIR])],
  };
  writeFileSync(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
  report(true, 'Permissions', `added ${missing.length} allow rule(s)${dirsMissing ? ` and ${DASHBOARD_DIR} as a working directory` : ''} to ~/.claude/settings.json (backup: settings.json.bak)`);
}

// --------------------------------------------------------------- output
const mark = (ok) => (ok === true ? '✔' : ok === false ? '✖' : '•');
for (const r of results) console.log(`${mark(r.ok)} ${r.name.padEnd(26)} ${r.detail}`);
const failed = results.filter((r) => r.ok === false);
console.log(failed.length ? `\n${failed.length} item(s) need attention.` : '\nReady. In Claude Code: /investigate-hosting <shopper | guid | trace id | FullStory link> [issue]');
process.exit(failed.length ? 1 : 0);
