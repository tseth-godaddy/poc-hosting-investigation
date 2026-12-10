# Phase 4: Code on main (subagent)

Runs only when gather decided the code matters (`digest.md` → *Code check: needed*, with the reason).

**Rules.** Read-only: change nothing. Your **only** shell command is `node <SKILL_DIR>/scripts/code.mjs` (no `git`, `cd`, `rg`, `cat`, `ls`, pipes or `&&`; anything else asks the user for permission). Tag every finding `confirmed` (you read the code path on main) or `suspected`. Aim for **at most 6 tool calls**.

**Question:** does the code on **main** produce what the logs show? Logs say what happened; the code says why, or shows the logs are misleading.

## Tools

`code.mjs` always reads `origin/main`, whatever branch the local clone is on:

```bash
node <SKILL_DIR>/scripts/code.mjs show  <repo> <path> --lines 150-200     # a file slice with line numbers
node <SKILL_DIR>/scripts/code.mjs grep  <repo|all> "<literal>" [path]      # add --regex for a pattern
node <SKILL_DIR>/scripts/code.mjs log   <repo> <path> --since <YYYY-MM-DD> # recent commits on main
node <SKILL_DIR>/scripts/code.mjs files <repo> "<substring>"               # find a file by name
```

Repos: `hosting-web-apps`, `hcx-micro-cpanel` (shell), `hosting-experience-ui` (widget apps), `pcx-bff-api` (BFF), `hosting-api`, `hosting-agent`. For a repo the digest lists as not cloned, use the GitHub MCP read tools (`get_file_contents` with `branch: "main"`, `search_code`, `list_commits`).

## Steps

1. **Start from the leads.** `digest.md` → *Code check* lists `repo@main path:line` for the failing route and error in each layer. `show` around each lead (±25 lines) before searching anything new.
2. **Trace the path** for the top failure: BFF controller → hosting-api handler → hosting-agent handler → the cPanel UAPI call. For each hop, note the file:line and what it does on this error (passes the status through, maps it to 500, returns 501, retries).
3. **Compare with the logs.** If main already handles the case (for example the route is registered and implemented on main but the logs say `not_implemented`), the running build is behind main: category `deploy-lag`. Use `log` on that file to date the change (commit time isn't deploy time, so tag the deploy itself `suspected`).
4. **UI on failure** only if a lead or the issue points there: what the widget shows on this error. One file and line.

**PR candidate** only for a `confirmed` defect on main (not cPanel, account state, server or deploy lag): repo, files, minimal change. Don't edit anything.

## Return

Write this JSON to `<caseDir>/patch-code.json` with the Write tool (the only file you write), then reply with one line: `patch-code.json: <n> findings, <takeaway>`.

```json
{
  "findings": [
    {
      "title": "ListDomains is implemented on hosting-agent main; the server runs an older build",
      "confidence": "confirmed | suspected",
      "category": "code | deploy-lag | recent-change | ux-on-error",
      "detail": "what main does, with the function; whether it matches the logs",
      "why": "2–3 lines: the mechanism behind it (code path, missing rollout, cPanel rule, error mapping) and why it matters",
      "evidence": [{ "source": "code", "text": "hosting-agent@main internal/server/server.go:172 registers GET /v1/accounts/{account}/domains → handleListDomains" }]
    }
  ],
  "analysis": {
    "codePath": [
      { "layer": "bff", "repo": "pcx-bff-api", "path": "apps/bff/src/controllers/hosting/domain-management/views-index.ts", "line": 40, "does": "calls hosting-api; any non-2xx becomes 500 'Cannot view domain management index - cpanel.'" },
      { "layer": "api", "repo": "hosting-api", "path": "cmd/api/server/router.go", "line": 81, "does": "routes to Domains.ListDomains, which relays the agent's status" },
      { "layer": "agent", "repo": "hosting-agent", "path": "internal/server/server.go", "line": 172, "does": "handleListDomains on main; older builds fall through to the 501 handler" }
    ]
  },
  "timeline": [{ "t": "ISO commit time", "source": "code", "severity": "info", "title": "hosting-agent #115 adds ListDomains to main", "detail": "commit, not deploy" }],
  "codeRefs": [{ "repo": "hosting-agent", "ref": "main", "path": "internal/server/server.go", "line": 172, "note": "handleListDomains" }],
  "prCandidate": null,
  "unknowns": [],
  "agentNotes": { "code": "two sentences: what main does on this path, whether it matches the logs, PR yes/no" }
}
```

At most 3 findings, 5 `codePath` hops, 6 `codeRefs` and 3 timeline entries. Line numbers are from main. `prCandidate`, when set, is `{ "repo", "files", "change", "why" }`.
