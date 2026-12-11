# investigate-hosting

A Claude Code skill that investigates Hosting Unchained customer problems in the cPanel tools widgets: File Manager, FTP, MySQL, Email, Domain Management, Redirects, IP Blocker and SSL.

Paste anything that identifies the customer. The issue description is optional.

```
/investigate-hosting 10376693
/investigate-hosting 10376693 domain management won't load
/investigate-hosting f6e0f04b-c893-11f1-8c90-cf7adc8c6596
/investigate-hosting 5ce5f704160e7cfcf8d1d9a4cbf85505
/investigate-hosting https://app.fullstory.com/ui/YKBRC/session/…
```

The skill then:

1. Resolves the input to a shopper and their cPanel accounts.
2. Pulls their BFF, hosting-api and diablo-api activity from Kibana, and joins it across services on the trace ID.
3. Finds the hosting-agent server they hit, and checks that server's health for all customers.
4. Builds the **widget catalog from the repos**, so new widgets need no changes to the skill.
5. Decides whether the code on main has to be read. A 501, a 500, a BFF-only failure or an unexplained agent error needs it; a clear cPanel reason, a server-wide outage or no failures don't. It also finds the starting points on main (the route and error in each repo).
6. Runs three or four agents in parallel:
   - BFF and UI;
   - hosting-api and hosting-agent;
   - FullStory sessions (what the customer actually saw);
   - code on main, only when step 5 says so.
7. Correlates everything on one clock, and checks history: a playbook of real alert and feedback threads, past cases, and Slack if connected.
8. Writes the verdict, customer impact and recommendations; the Slack update is built from them with verified links.

When the analysis is done, the result opens on a **local dashboard**: a static page opened from disk, so there is no server and nothing to start. The chat answer stays short and links to it. The sidebar has Overview (root cause, flow, impact, next steps), Logs (the failing lines from each layer, one Kibana link per failure), Traces, and Analysis, with sub-tabs for the summary, each layer, the code path on main, the timeline, the causes ruled out, and every query.

Everything is **read-only**: Kibana calls go through an allowlist that only permits searches, and only FullStory's read tools are used.

## Setup (once)

Requires Node 18+ and Claude Code.

```bash
git clone git@github.com:tseth-godaddy/poc-hosting-investigation.git
cd poc-hosting-investigation
cp .env.example .env        # fill in the keys (see below)
node scripts/setup.mjs      # checks keys, adds the FullStory MCP to Claude Code, registers the skill, pre-approves its commands
```

### Claude Code permissions (so it doesn't ask at every step)

A case takes about four tool calls in the main context (gather, merge, one write, finish), plus the agents. Subagents don't inherit the skill's `allowed-tools`, so without these rules Claude Code asks for every script run, every case file read and every patch written. `setup.mjs` adds them to `~/.claude/settings.json` (backing up the old file to `settings.json.bak`); `node scripts/setup.mjs --check` tells you if any are missing.

To add them by hand instead, merge this into `~/.claude/settings.json`, replacing `<you>` with your user name and the `Read(~/Documents/…)` path with where you cloned this repo:

```json
{
  "permissions": {
    "allow": [
      "Bash(node */scripts/gather.mjs *)",
      "Bash(node */scripts/report.mjs *)",
      "Bash(node */scripts/es-read.mjs *)",
      "Bash(node */scripts/catalog.mjs *)",
      "Bash(node */scripts/code.mjs *)",
      "Bash(node */scripts/setup.mjs *)",
      "Bash(node /Users/<you>/.claude/skills/investigate-hosting/scripts/gather.mjs *)",
      "Bash(node /Users/<you>/.claude/skills/investigate-hosting/scripts/report.mjs *)",
      "Bash(node /Users/<you>/.claude/skills/investigate-hosting/scripts/es-read.mjs *)",
      "Bash(node /Users/<you>/.claude/skills/investigate-hosting/scripts/catalog.mjs *)",
      "Bash(node /Users/<you>/.claude/skills/investigate-hosting/scripts/code.mjs *)",
      "Read(~/.hosting-rca/**)",
      "Write(~/.hosting-rca/**)",
      "Edit(~/.hosting-rca/**)",
      "Read(~/.claude/skills/investigate-hosting/**)",
      "Read(~/Documents/hosting/poc-hosting-investigation/**)",
      "mcp__github__get_file_contents",
      "mcp__github__search_code",
      "mcp__github__list_commits",
      "mcp__fullstory__build_segment",
      "mcp__fullstory__get_sessions",
      "mcp__fullstory__get_user_details",
      "mcp__fullstory__get_session_events",
      "mcp__fullstory__list_orgs",
      "mcp__fullstory__review-summary",
      "mcp__fullstory__review-open",
      "mcp__fullstory__review-zoom",
      "mcp__fullstory__review-snapshot",
      "mcp__fullstory__review-close"
    ],
    "additionalDirectories": ["/Users/<you>/.hosting-rca"]
  }
}
```

`setup.mjs` also adds the `node <clone>/scripts/…` forms of the script rules and the `mcp__plugin_fullstory_fullstory__` names, used when FullStory is installed as a plugin. Absolute paths outside your home folder start with `//` in Claude Code rules (for example `Read(//opt/hosting/poc-hosting-investigation/**)`).

What these allow:
- the skill's own scripts, which only read Kibana and the repos' `origin/main`;
- reading and writing case files in `~/.hosting-rca`, where cases live;
- reading the skill's phase instructions and references;
- FullStory's read tools and the GitHub read tools.

`slack.mjs` is deliberately not on the list, so posting to Slack always asks. Nothing that deletes or changes Kibana, FullStory or GitHub is allowed. The code agent reads main only through `scripts/code.mjs`, so no raw `git` rule is needed.

Old one-off approvals in `.claude/settings.local.json` (for example a single `report.mjs merge <caseId>` command or a `Read` of one case folder) are safe to delete once these rules are in place.

**Code is checked on main.** Local clones are often on feature branches, so gather fetches `origin/main` for hosting-web-apps, hcx-micro-cpanel, hosting-experience-ui, pcx-bff-api, hosting-api and hosting-agent, and the code agent reads main (or GitHub). A cause is CONFIRMED only when the logs and main agree; when main already handles the case, the verdict is a rollout gap, not a code bug.

`setup.mjs` is idempotent, and `--check` reports without changing anything. It never prints key values.

| `.env` key | Where to get it |
|---|---|
| `BFF_KIBANA_API_KEY` | wingcorepx non-prod Kibana → Stack Management → API keys (read-only role) |
| `HOSTING_API_KIBANA_API_KEY` | cpanelprov non-prod Kibana → Stack Management → API keys (read-only role) |
| `PROD_BFF_KIBANA_API_KEY` | wingcorepx **prod** Kibana → Stack Management → API keys (read-only role) |
| `PROD_HOSTING_API_KIBANA_API_KEY` | cpanelprov **prod** Kibana → Stack Management → API keys (read-only role) |
| `FULLSTORY_API_KEY` | FullStory → Settings → API keys. A FullStory admin must enable StoryAI and MCP |
| `SLACK_WEBHOOK_URL` (optional) | Slack → Apps → Incoming Webhooks → the channel that should get updates |
| `SLACK_AUTO_SEND` (optional) | `true` posts every finished case automatically; otherwise the skill asks first |

`.env` holds only secrets. Everything else is built into `scripts/lib.mjs`, and any of it can be overridden by adding the name to `.env`:

| Override | Default |
|---|---|
| `BFF_KIBANA_URL`, `HOSTING_API_KIBANA_URL` (and `PROD_…`) | wingcorepx / cpanelprov `non-prod-usw2` and `prod-usw2` |
| `BFF_KIBANA_SPACE`, `HOSTING_API_KIBANA_SPACE` | `hosting`, default space |
| `HOSTING_API_INDEX`, `BFF_TRACE_INDEX`, `BFF_ERROR_INDEX`, `DIABLO_INDEX` (and `PROD_…`) | `logs-gdelastic.katana.*-*`, `traces-apm-*`, `logs-apm.error-*`, `diablo-{nonprod,prod}-essp-dp-*` |
| `DEFAULT_ENV` | `prod` when its keys are set |
| `FULLSTORY_ORG_ID` | `YKBRC` |
| `GRAFANA_AGENT_URL`, `ENTITLEMENTS_URL`, `IMPERSONATE_URL` | hosting-agent overview, fulfillment entitlements, CTK |
| `HOSTING_WORKSPACE`, `HI_DASHBOARD_DIR` | the repo's parent folder, `~/.hosting-rca` |

The skill is available two ways:

- **From anywhere:** `setup.mjs` links this repo to `~/.claude/skills/investigate-hosting`.
- **Inside this repo:** `.claude/skills/investigate-hosting` points at the repo root, so Claude Code finds the skill without any setup.

## How it works

```
/investigate-hosting <anything> [issue]
│
├─ gather.mjs     shopper → Kibana (read-only) → join on trace.id → failure groups + verified ES|QL queries
│                 → failing log lines → fetch origin/main of the 6 repos → code check + leads
│                 → digest.md                                                                    ~12 s
│
├─ Phase 1  BFF & UI agent ─────────┐
├─ Phase 2  hosting-api agent ──────┤ parallel; each reads digest.md and writes patch-<phase>.json
├─ Phase 3  FullStory agent (MCP) ──┤
├─ Phase 4  code agent (main) ──────┘ only when the code check says it's needed
│
├─ report.mjs merge    all agent patches in one call
└─ Phase 5  verdict: logs + code on main must agree → patch-final.json → report.mjs finish
            → opens the dashboard · chat: 3-line RCA, 2 evidence lines, dashboard link
```

| Path | Purpose |
|---|---|
| `SKILL.md` | Orchestrator: rules, evidence discipline, workflow |
| `phases/phase-*.md` | Instructions for each phase and agent, with exact return formats |
| `references/` | Widget → URL → BFF route → API package map, data sources and fields, known patterns |
| `scripts/gather.mjs` | Phase 0 data collection (read-only) |
| `scripts/code.mjs` | Read-only `grep`, `show`, `log` and `files` on origin/main of the repos; the code agent's only shell command |
| `scripts/catalog.mjs` | Derives the widget catalog and every hosting-api route template from **origin/main** of the repos; cached in `.cache/`, rebuilt when main moves |
| `references/triage-playbook.md` | Real cases from the alerts and feedback channels; add new ones as they're settled |
| `scripts/report.mjs` | `merge` (all agent patches), `finish` (final patch + close), `phase`, `open`, `url` |
| `scripts/es-read.mjs` | Ad-hoc read-only Elasticsearch queries for follow-ups |
| `scripts/slack.mjs` | Dry run or `--send` of the Slack update through the webhook |
| `scripts/setup.mjs` | One-time setup and health check |
| `dashboard/` | Dashboard source. It is copied to `~/.hosting-rca/` (set `HI_DASHBOARD_DIR` to change), where cases also live, because macOS blocks browsers from reading local pages inside ~/Documents |

## Opening the dashboard

`report.mjs open` opens the case in Chrome, Edge, Brave or Arc, if one is installed. Those browsers keep the `#/case/<id>` part of `file://` links. Safari sandboxes local files and can drop that part, so it's only the fallback. Even then, the page shows the case that was opened last, using `~/.hosting-rca/data/focus.js`. To reopen any case: `node scripts/report.mjs open <caseId>`.

## Environments

Each environment has its own Kibana clusters and read-only keys in `.env`:

| Environment | BFF Kibana | hosting-api Kibana | Keys |
|---|---|---|---|
| non-prod | wingcorepx non-prod (space `hosting`) | cpanelprov non-prod | `BFF_KIBANA_API_KEY`, `HOSTING_API_KIBANA_API_KEY` |
| prod | `wingcorepx-prod-usw2` (space `hosting`) | `cpanelprov-prod-usw2` | `PROD_BFF_KIBANA_API_KEY`, `PROD_HOSTING_API_KIBANA_API_KEY` |

The prod URLs are pre-filled; only the two prod keys are needed. With `--env auto` (the default), gather resolves the shopper in every environment that has keys and uses the one with activity. `DEFAULT_ENV` breaks ties. Force one with `--env prod` or `--env nonprod`. FullStory is always prod (org YKBRC) and also records test sessions. The prod diablo index name (`PROD_DIABLO_INDEX`) is a guess until verified.

## Dashboard

A static page opened from disk (`~/.hosting-rca/index.html`), with no server. Dark and light themes. It opens when the verdict is written. The header has the title, confidence / severity / scope chips, *Entitlements*, *Impersonate* (CTK), *FullStory* (when a session was found) and *Copy Slack update*. The sidebar has five sections:

- **Overview:** the root cause in one line, the request flow (Shopper → BFF → hosting-api → hosting-agent → cPanel), and one row per service with 1–2 lines on what it did in this case. Clicking a node or row opens its failing logs, traces, or what the customer saw. On the right: impact numbers, next steps, the 3-line summary, and the server.
- **Logs:** the failing lines from every layer, merged per failing request, with one *Open in Kibana* per failure on matching timestamps.
- **Traces:** each failing operation hop by hop (BFF → API → agent), with trace and request IDs and an APM link.
- **Analysis:** *Summary* (RCA, evidence, findings with *what happened* and *why it happens*, the code check), *Layers*, *Timeline*, *Ruled out*, and *Queries*. Each query says what it shows (status codes, the most common error message) and why to open it.
- **Recommendations:** fixes from the verdict, each with priority, type (mitigate, fix, investigate, prevent), why, steps, and how to verify; plus a possible code change when phase 4 confirmed a defect.

Gather runs every query once before linking it, so a query on the dashboard always returns the failing rows. BFF queries filter on `X-Rl-Shopper-Id`, the header the BFF actually logs for most routes.

The Slack update is built by `report.mjs finish` from the verdict and the verified links, always in the same order: details (widget, shopper, account, environment, failing request, server), issue, root cause, evidence with Kibana links, next step, and links to the hosting-api and BFF logs, the APM trace and the FullStory session.

## Safety

- Kibana: `scripts/lib.mjs` refuses every Elasticsearch call except search, count, field caps, mapping, ES|QL query and index listing.
- FullStory: the skill forbids `update_*` and every `build_*` tool except an unsaved `build_segment`, used to discover sessions by account GUID.
- No secrets are written to the dashboard. BFF trace `_source` is restricted, so cookies, auth headers and query strings are never fetched.
- No pull request and no Slack post happen without your confirmation, unless you set `SLACK_AUTO_SEND=true`.
