---
name: investigate-hosting
description: Investigate a Hosting Unchained customer problem in the cPanel tools widgets (File Manager, FTP, MySQL, Email, Domain Management, Redirects, IP Blocker, SSL). Takes any identifier for the customer (shopper ID, cPanel account GUID, request ID, trace ID or FullStory link) plus an optional issue. Pulls BFF and hosting-api logs from Kibana, the customer's FullStory sessions and the code, then answers with a 3-line RCA, 2 lines of evidence and a link to a local dashboard. Use when someone pastes a shopper or an error for a hosting widget, or asks what happened to a customer.
argument-hint: <shopper | account guid | request id | trace id | FullStory url> [issue]
allowed-tools:
  - Bash(node */scripts/gather.mjs *)
  - Bash(node */scripts/report.mjs *)
  - Bash(node */scripts/es-read.mjs *)
  - Bash(node */scripts/catalog.mjs *)
  - Bash(node */scripts/code.mjs *)
  - Bash(node */scripts/setup.mjs *)
  - Read
  - Grep
  - Glob
  - Task
  - Edit(~/.hosting-rca/**)
  - Write(~/.hosting-rca/**)
  - mcp__github__get_file_contents
  - mcp__github__search_code
  - mcp__github__list_commits
  - mcp__fullstory__build_segment
  - mcp__fullstory__get_sessions
  - mcp__fullstory__get_user_details
  - mcp__fullstory__review-summary
  - mcp__fullstory__review-open
  - mcp__fullstory__review-zoom
  - mcp__fullstory__review-snapshot
  - mcp__fullstory__review-close
  - mcp__fullstory__get_session_events
  - mcp__fullstory__list_orgs
  - mcp__plugin_fullstory_fullstory__build_segment
  - mcp__plugin_fullstory_fullstory__get_sessions
  - mcp__plugin_fullstory_fullstory__get_user_details
  - mcp__plugin_fullstory_fullstory__review-summary
  - mcp__plugin_fullstory_fullstory__review-open
  - mcp__plugin_fullstory_fullstory__review-zoom
  - mcp__plugin_fullstory_fullstory__review-snapshot
  - mcp__plugin_fullstory_fullstory__review-close
  - mcp__plugin_fullstory_fullstory__get_session_events
  - mcp__plugin_fullstory_fullstory__list_orgs
---

# Investigate Hosting

`SKILL_DIR` is the base directory Claude Code shows when this skill loads. Run scripts as `node <SKILL_DIR>/scripts/<name>.mjs` with the literal absolute path.

## Hard rules

1. **Read-only, always.** Never delete, update or write anything in Kibana or FullStory. Kibana is reached only through `scripts/*.mjs`, which refuse anything but searches. FullStory: only the read tools named in `phases/phase-3-fullstory.md`.
2. **No secrets in output:** no API keys, cookies, authorization headers, trace query strings, or `.env` contents. Never ask the user to paste keys.
3. **No pull request** unless the user says yes (draft only, CONFIRMED code defect only). **No Slack post** without a yes, unless `SLACK_AUTO_SEND=true`.
4. **Only this invocation's input.** Don't carry findings over from an earlier case.
5. **Evidence:** every claim comes from data you queried; tag it CONFIRMED or SUSPECTED; correlation is not causation (match trace, route or time).

## Input

`$ARGUMENTS` is free text. The first identifier is the subject; the rest is the issue. 4–12 digits: shopper. UUID: account GUID or request ID. 32 hex: trace ID. `app.fullstory.com/…/session/…`: FullStory session. For a pasted Slack alert or feedback post, extract a trace ID, then a shopper ID, then an account GUID.

Print one line first: `Investigating: <subject> (<type>), issue="<text or none>"`.

## Run (about 4 tool calls in this context)

**1. Gather** (one command, about 10 s):

```bash
node <SKILL_DIR>/scripts/gather.mjs "<subject>" --issue "<issue>"
```

It finds the shopper, queries both Kibana clusters, joins the layers on `trace.id`, builds the failure groups with **verified Kibana queries** and their failing log lines, decides whether the code on main must be read (`codeCheck` in its output, with leads), and writes `digest.md`. The dashboard opens only at the end, from `finish`. Don't run anything else before step 2.

- Exit code not 0: show the first stderr line and run `node <SKILL_DIR>/scripts/setup.mjs --check`.
- `totals` all zero: the shopper isn't in that environment. Try `--env prod` or `--env nonprod`; if still nothing, run only the FullStory agent.
- A FullStory URL subject: run the FullStory agent first to get the shopper, then gather with `--id <same caseId>`.

**2. Agents, in parallel, in one message.** Three or four Task calls, `subagent_type: general-purpose`, in the foreground. Use this prompt, changing only the phase file and name:

```
Read <SKILL_DIR>/phases/phase-<n>-<name>.md and follow it exactly.
SKILL_DIR=<SKILL_DIR>
caseDir=<caseDir from gather>
shopper=<shopperId> issue="<issue or none>"
```

Phases: `phase-1-bff`, `phase-2-api`, `phase-3-fullstory`, and `phase-4-code` **only when gather printed `codeCheck.needed: true`**. When it's false (no failures, a clear cPanel reason, a server-wide outage), gather has already marked the code phase skipped with the reason; don't start that agent. Each agent writes its own `patch-<name>.json` and replies with one line.

**3. Merge** (one command):

```bash
node <SKILL_DIR>/scripts/report.mjs merge <caseId>
```

**4. Verdict.** Read `<SKILL_DIR>/phases/phase-5-verdict.md` and follow it: read `digest.md` and the agents' patches, write `patch-final.json`, run `report.mjs finish <caseId>` (this opens the dashboard), and give the short chat answer.

Don't add extra `report.mjs phase` calls, re-read files you already have, or print the patches.

## Failure handling

- **The FullStory MCP isn't connected:** skip phase 3 (`report.mjs phase <caseId> fullstory skipped "FullStory MCP not connected"`); the logs usually suffice.
- **A script fails:** mark that phase `failed` with the first error line and continue with what exists. Never retry in a loop.
- **An alert names a server but no customer:** query that server read-only with `es-read.mjs` (hosting-agent spans by `destination.address`, see `references/data-sources.md`), pick the most affected shopper, then run the normal flow.
