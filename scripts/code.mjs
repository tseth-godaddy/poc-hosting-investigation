#!/usr/bin/env node
// Read-only code lookups on origin/main of the hosting repos. The code agent's only shell command, so it never
// needs another permission. Nothing here writes, checks out or fetches.
//
//   node scripts/code.mjs grep  <repo|all> "<text>" [path…] [--regex] [--tests]
//   node scripts/code.mjs show  <repo> <path> [--lines 120-180]
//   node scripts/code.mjs log   <repo> [path…] [--since 2026-12-01]
//   node scripts/code.mjs files <repo> "<substring>"
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPOS } from './catalog.mjs';
import { config } from './lib.mjs';

const MAX_GREP = 40;
const MAX_SHOW = 200;
const MAX_LINE = 220;
const NO_TESTS = [':(exclude,glob)**/*_test.go', ':(exclude,glob)**/*.test.*', ':(exclude,glob)**/*.spec.*', ':(exclude,glob)**/__tests__/**', ':(exclude,glob)**/testdata/**'];

const dirOf = (repo) => path.join(config().workspace, repo);
const run = (repo, args) => {
  try {
    return execFileSync('git', ['-C', dirOf(repo), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (err) {
    return err.status === 1 ? '' : null;
  }
};

/** origin/main when the clone has it, otherwise HEAD (flagged, since it may be a feature branch). */
export function refOf(repo) {
  if (!existsSync(dirOf(repo))) return null;
  return run(repo, ['rev-parse', '--verify', '--quiet', 'origin/main']) ? 'origin/main' : run(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']) ? 'HEAD' : null;
}

/** Matches on main as { repo, ref, path, line, text }. */
export function grepMain(repo, text, paths = [], { regex = false, tests = false, limit = MAX_GREP } = {}) {
  const ref = refOf(repo);
  if (!ref) return [];
  const out = run(repo, ['grep', '-n', '-I', regex ? '-E' : '-F', '-e', text, ref, '--', ...(paths.length ? paths : ['.']), ...(tests ? [] : NO_TESTS)]) ?? '';
  return out
    .split('\n')
    .filter(Boolean)
    .slice(0, limit)
    .map((l) => {
      const m = l.slice(ref.length + 1).match(/^(.*?):(\d+):(.*)$/);
      return m && { repo, ref, path: m[1], line: Number(m[2]), text: m[3].trim().slice(0, MAX_LINE) };
    })
    .filter(Boolean);
}

export function showMain(repo, file, from = 1, to = from + MAX_SHOW - 1) {
  const ref = refOf(repo);
  const body = ref && run(repo, ['show', `${ref}:${file}`]);
  if (body == null) return null;
  const lines = body.split('\n');
  const end = Math.min(to, from + MAX_SHOW - 1, lines.length);
  return { ref, total: lines.length, from, to: end, lines: lines.slice(from - 1, end) };
}

export function logMain(repo, paths = [], since = null) {
  const ref = refOf(repo);
  if (!ref) return [];
  const out = run(repo, ['log', ref, '-n', '15', '--date=short', '--pretty=%h%x09%ad%x09%an%x09%s', ...(since ? [`--since=${since}`] : []), '--', ...paths]) ?? '';
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha, date, author, subject] = l.split('\t');
      return { sha, date, author, subject };
    });
}

export function filesMain(repo, needle) {
  const ref = refOf(repo);
  const out = ref ? run(repo, ['ls-tree', '-r', '--name-only', ref]) ?? '' : '';
  return out.split('\n').filter((f) => f && f.toLowerCase().includes(needle.toLowerCase()));
}

// ---------------------------------------------------------------------- CLI

const main = () => {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const i = argv.indexOf(name);
    if (i < 0) return null;
    const v = argv[i + 1];
    argv.splice(i, 2);
    return v ?? '';
  };
  const bool = (name) => {
    const i = argv.indexOf(name);
    if (i >= 0) argv.splice(i, 1);
    return i >= 0;
  };
  const lines = flag('--lines');
  const since = flag('--since');
  const regex = bool('--regex');
  const tests = bool('--tests');
  const [cmd, repo, ...rest] = argv;
  const known = Object.values(REPOS);
  const usage = () => {
    console.error(`usage: code.mjs grep <repo|all> "<text>" [path…] [--regex] [--tests]
       code.mjs show <repo> <path> [--lines 120-180]
       code.mjs log <repo> [path…] [--since YYYY-MM-DD]
       code.mjs files <repo> "<substring>"
repos: ${known.join(', ')}`);
    process.exit(2);
  };
  if (!cmd || !repo || (repo !== 'all' && !known.includes(repo)) || (repo === 'all' && cmd !== 'grep')) usage();
  const note = (r) => (refOf(r) === 'HEAD' ? `# ${r}: no origin/main, showing HEAD (may be a feature branch)\n` : '');

  if (cmd === 'grep') {
    const [text, ...paths] = rest;
    if (!text) usage();
    for (const r of repo === 'all' ? known : [repo]) {
      const hits = grepMain(r, text, paths, { regex, tests });
      if (!hits.length) continue;
      process.stdout.write(note(r));
      for (const h of hits) console.log(`${r}@main ${h.path}:${h.line}: ${h.text}`);
      if (hits.length === MAX_GREP) console.log(`# ${r}: first ${MAX_GREP} matches only; narrow the path or text`);
    }
  } else if (cmd === 'show') {
    const [file] = rest;
    if (!file) usage();
    const [a, b] = (lines ?? '1').split('-').map(Number);
    const s = showMain(repo, file, a || 1, b || (a || 1) + MAX_SHOW - 1);
    if (!s) return console.log(`# ${repo}@main has no ${file}`);
    process.stdout.write(note(repo));
    console.log(`# ${repo}@main ${file} lines ${s.from}-${s.to} of ${s.total}`);
    s.lines.forEach((l, i) => console.log(`${String(s.from + i).padStart(5)}  ${l.slice(0, MAX_LINE)}`));
  } else if (cmd === 'log') {
    process.stdout.write(note(repo));
    for (const c of logMain(repo, rest, since)) console.log(`${c.sha} ${c.date} ${c.author}: ${c.subject}`);
  } else if (cmd === 'files') {
    const [needle] = rest;
    if (!needle) usage();
    const files = filesMain(repo, needle);
    files.slice(0, 60).forEach((f) => console.log(f));
    if (files.length > 60) console.log(`# ${files.length - 60} more; narrow the substring`);
  } else usage();
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
