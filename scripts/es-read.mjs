#!/usr/bin/env node
// Ad-hoc read-only Elasticsearch query through Kibana, for follow-up questions during an investigation.
//   node scripts/es-read.mjs [--env prod|nonprod] <bff|api> <GET|POST> <path> [json-body]
// Use the case's environment (report.subject.environment). Anything that is not a search or lookup is refused.
import { config, esRequest, isReadOnly } from './lib.mjs';

const argv = process.argv.slice(2);
const envAt = argv.indexOf('--env');
const envName = envAt >= 0 ? argv.splice(envAt, 2)[1] : 'nonprod';
const [target, method, esPath, body] = argv;
const cluster = config(envName === 'non-prod' ? 'nonprod' : envName).clusters[target];
if (!cluster || !method || !esPath) {
  console.error('usage: es-read.mjs [--env prod|nonprod] <bff|api> <GET|POST> <path> [json-body]');
  process.exit(2);
}
if (!cluster.key) {
  console.error(`${cluster.name}: no API key in .env`);
  process.exit(2);
}
if (!isReadOnly(method, esPath)) {
  console.error(`refused: ${method} ${esPath} is not on the read-only allowlist`);
  process.exit(3);
}
try {
  process.stdout.write(JSON.stringify(await esRequest(cluster, method, esPath, body)));
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
