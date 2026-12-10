# Phase 2: hosting-api and hosting-agent (subagent)

**Rules.** Read-only. Never quote cookies, auth headers or query strings. Tag every finding `confirmed` (you saw it in the data) or `suspected` (inference). Don't run bash; use Read and Grep. Aim for **under 8 tool calls**.

**Question:** which hosting-api operations failed, in which layer (hosting-api, hosting-agent or cPanel), and is it this shopper only, the server, or many shoppers?

## Inputs (case directory)

1. `digest.md`: **start here.** Failures `F<n>` with the hosting-api error, the failing hosting-agent span and server, verified queries, server health for all customers, and blast radius.
2. `SKILL_DIR/references/triage-playbook.md`: real past cases. Match on operation, error text and server; treat a match as a hypothesis to verify.
3. Only for a detail the digest lacks, Grep `facts.json` (`traceChains`, `writes`, `diablo`) or `raw/api-errors.json`.

## Steps

1. **Failure layer per F-group:**
   - The failing span is `GET/POST/DELETE hostagent` with 5xx and the error says `agent HTTP 5xx`, `upstream_error` or `not_implemented`: the **hosting-agent / cPanel** layer. The real cPanel reason is only in `/var/log/hosting-agent/hosting-agent.log` on that server; add an unknown with the `request_id` to grep for.
   - An error from hosting-api itself (validation, bind, DB, auth) with no agent span: **hosting-api**.
   - 4xx with a validation message: **customer input or contract**.
2. **What worked:** other operations on the same account and server that succeeded in the same window (the digest's working ops). That isolates the broken operation; cite it.
3. **Scope:** server health for all customers (server-wide?) and blast radius (other shoppers on the same route). Say "isolated" only when both are clean. Name the server.

## Return

Write this JSON to `<caseDir>/patch-api.json` with the Write tool (the only file you write), then reply with one line: `patch-api.json: <n> findings, <takeaway>`.

```json
{
  "findings": [
    {
      "title": "hosting-agent returns 501 not_implemented for ListDomains; hosting-api passes it through",
      "confidence": "confirmed | suspected",
      "category": "hosting-agent | hosting-api | cpanel | contract | blast-radius",
      "detail": "numbers, UTC times, server",
      "why": "2–3 lines: the mechanism behind it (code path, missing rollout, cPanel rule, error mapping) and why it matters",
      "evidence": [
        { "source": "api", "text": "12× 501 GET /v1/accounts/*/domains, Dec 9 14:05–14:54 UTC", "query": "q1" },
        { "source": "apm", "text": "GET hostagent → 501 on sxb1tlzcpnl234776", "query": "q3", "traceId": "…" }
      ]
    }
  ],
  "analysis": {
    "layers": {
      "api": { "status": "failing | passed-through | ok | unknown", "summary": "1–2 lines: what hosting-api did with the request and the agent's answer", "points": [{ "text": "12× 501 GET /v1/accounts/*/domains, error not_implemented", "query": "q1" }] },
      "agent": { "status": "failing | ok | unknown", "summary": "1–2 lines: which server, which operation, what it returned, and whether other operations on that server worked", "points": [{ "text": "GET hostagent → 501 on sxb1tlzcpnl234776; redirects and FTP on the same server returned 200", "query": "q3" }] }
    }
  },
  "unknowns": ["Real cPanel error: only in hosting-agent.log on <server>; grep request_id <id>"],
  "followUp": [],
  "agentNotes": { "api": "two sentences: failure layer, first failure, scope" }
}
```

At most 4 findings. `query` is the digest query id that shows the evidence. `analysis.layers.api` and `.agent` are the dashboard's hosting-api and hosting-agent tabs: up to 4 points each, with numbers and UTC times.
