#!/usr/bin/env node
// Posts a case's Slack update through an incoming webhook (SLACK_WEBHOOK_URL in .env).
//   node scripts/slack.mjs <caseId>          dry run: print what would be sent
//   node scripts/slack.mjs <caseId> --send   post it
import { config, readReport, saveReport } from './lib.mjs';

const [id, flag] = process.argv.slice(2);
if (!id) {
  console.error('usage: slack.mjs <caseId> [--send]');
  process.exit(2);
}

const { env } = config();
const report = readReport(id);
if (!report.slackMessage) {
  console.error('This case has no slackMessage yet; merge the synthesis first.');
  process.exit(2);
}

const text = report.slackMessage
  .split('\n')
  .filter((line) => !/file:\/\/|\/Users\/|dashboard\/data\//.test(line))
  .join('\n')
  .replace(/\*\*(.+?)\*\*/g, '*$1*');
const payload = {
  text,
  blocks: [
    { type: 'section', text: { type: 'mrkdwn', text: text.slice(0, 2900) } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: `Hosting investigation \`${report.id}\` · read-only analysis, verify before acting` }] },
  ],
};

if (flag !== '--send') {
  console.log(JSON.stringify(payload, null, 2));
  console.log(env.SLACK_WEBHOOK_URL ? '\nDry run. Add --send to post.' : '\nDry run. Set SLACK_WEBHOOK_URL in .env to enable posting.');
  process.exit(0);
}

const url = env.SLACK_WEBHOOK_URL || '';
if (!/^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\//.test(url)) {
  console.error('SLACK_WEBHOOK_URL is missing or is not a hooks.slack.com URL.');
  process.exit(2);
}
const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
if (!res.ok) {
  console.error(`Slack rejected the message: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  process.exit(1);
}
report.slackPostedAt = new Date().toISOString();
saveReport(report);
console.log('Posted to Slack.');
