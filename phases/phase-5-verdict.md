# Phase 5: Verdict (main context)

You have `digest.md` and the agent patches (`patch-bff.json`, `patch-api.json`, `patch-fullstory.json`, and `patch-code.json` when the code check ran) in the case directory. Read those, nothing bigger. Don't open `facts.json` unless the patches disagree on something you can't settle otherwise.

You are writing for an on-call engineer who has two minutes. Every sentence must carry a fact from this case (a number, a route, a status, a server, a time, a file). No generic advice, no filler, no hedging words like "may" or "possibly" on CONFIRMED points.

## 1. Decide

- Line the evidence up per failure group: customer action (FullStory) → BFF → hosting-api → hosting-agent → cPanel → code.
- When sources disagree: logs decide **what failed**, FullStory **what the customer saw**, code **why**. Put a disagreement in `unknowns`.
- If an agent's patch has `followUp` queries, run them with `node <SKILL_DIR>/scripts/es-read.mjs --env <prod|nonprod> …` (read-only).
- If the cause isn't obvious, check `SKILL_DIR/references/triage-playbook.md`: suspended account, disk quota, reserved name, cPanel update, server offline, Illumio on 9443, rate limiting, preference-only feedback.
- **Don't take logs, traces or FullStory at face value.** The cause is CONFIRMED only when the logs and the code on main agree on the mechanism (phase 4). If main already handles the case, the cause is a deploy lag or the environment, not the code. If phase 4 couldn't check main, the cause stays SUSPECTED. When gather skipped the code check (a clear cPanel reason or a server-wide outage), the logs and that reason can make it CONFIRMED on their own.
- One primary cause. Scope comes from server health (server-wide?) and blast radius (other shoppers?).
- No failures found is a valid outcome. Say which layers you checked.

## 2. Write `<caseDir>/patch-final.json` (one Write)

```json
{
  "replace": ["findings", "unknowns"],
  "verdict": {
    "title": "Domain Management can't list domains (501 from hosting-agent)",
    "widget": "Domain Management",
    "keyReason": "at most 12 words, e.g. 'hosting-agent on sxb1tlzcpnl234776 predates ListDomains (501 not_implemented)'",
    "rca": [
      "What failed, for whom, since when: 'Domain Management fails to load for shopper 10559200 since Dec 9 14:05 UTC.'",
      "Mechanism and layer: 'hosting-agent on sxb1tlzcpnl234776 returns 501 not_implemented for ListDomains; hosting-api and the BFF pass it through as 500.'",
      "Scope and what's unknown: 'Only this account's domain list; redirects, MySQL and FTP calls on the same server succeed.'"
    ],
    "evidence": [
      { "text": "12× 501 on GET /v1/accounts/*/domains (14:05–14:54 UTC), each with GET hostagent → 501 on sxb1tlzcpnl234776", "queries": ["q1", "q3"] },
      { "text": "BFF returned 500 'Cannot view domain management index - cpanel.' for the same 12 requests", "queries": ["q4", "q5"] }
    ],
    "layer": "ui | bff | api | agent | cpanel",
    "category": "hosting-agent | hosting-api | bff | ui | cpanel | customer-input | platform | deploy-lag",
    "severity": "critical | high | medium | low | none",
    "confidence": "confirmed | suspected",
    "scope": "isolated | N shoppers affected | server-wide",
    "customerImpact": "what the customer saw and couldn't do, one sentence"
  },
  "services": [
    { "id": "ui", "status": "saw | ok | unknown", "note": "1–2 lines: what the customer saw" },
    { "id": "bff", "status": "fail | pass | ok | unknown", "note": "1–2 lines: what the BFF did with it" },
    { "id": "api", "status": "fail | pass | ok | unknown", "note": "…" },
    { "id": "agent", "status": "fail | pass | ok | unknown", "note": "…" },
    { "id": "cpanel", "status": "fail | ok | unknown", "note": "…" }
  ],
  "findings": [
    {
      "title": "short, specific",
      "confidence": "confirmed | suspected",
      "detail": "what happened, with numbers and UTC times",
      "why": "2–3 lines: the mechanism that makes it happen and why it matters for the fix",
      "evidence": [{ "source": "api", "text": "…", "query": "q1" }]
    }
  ],
  "unknowns": ["…"],
  "analysis": {
    "ruledOut": [{ "hypothesis": "Server-wide outage", "why": "176/191 calls on sxb1tlzcpnl234776 succeeded, including redirects and FTP" }],
    "scope": { "summary": "one sentence", "points": ["Only GET …/domains fails; other widgets on the same server work"] }
  },
  "recommendations": [
    {
      "priority": "P0 | P1 | P2",
      "type": "mitigate | fix | investigate | prevent",
      "title": "imperative and specific: 'Upgrade hosting-agent on sxb1tlzcpnl234776 to a build with PR #115'",
      "why": "one line tying it to the cause in this case",
      "steps": ["concrete step with the server, file, query or command", "…"],
      "verify": "how to tell it worked, e.g. 'q1 returns no new 501 after the rollout'",
      "owner": "team"
    }
  ]
}
```

### How to write each part

- **`rca`**: exactly 3 short sentences, plain words.
- **`evidence`**: exactly 2 lines. Each cites the digest query ids (`q…`) that show it; the dashboard and the Slack update turn them into Kibana links. Use only ids that exist in the digest.
- **`services`**: one entry per layer, in the order above. `note` is what that layer actually did in this case, 1–2 short lines with a number or a message. Use `fail` for the layer that produced the error, `pass` for layers that only relayed it, `ok` for layers that worked, `unknown` when no data reached you. These are the rows on the dashboard's Overview.
- **`findings`**: the agents' findings, merged: root cause first, then supporting; drop duplicates and noise; at most 6. Every finding needs `why`: not a restatement of `detail`, but the reason it happens (the code path, the missing rollout, the cPanel rule, the error mapping) and what that means for the fix.
- **`analysis.ruledOut`**: 2–4 plausible causes you checked and rejected, each with the number that rules it out (server-wide, cPanel error, recent UI/BFF change, account state, customer input). **`analysis.scope`**: blast radius from the digest, at most 3 points. Don't restate the agents' layer sections; they are already merged.
- **`recommendations`**: 2–4, derived from the mechanism, not from a template:
  - P0 `mitigate`: what unblocks this customer now (rollout, cPanel action, support workaround), or `investigate` to get the one missing piece of evidence (for example grep `hosting-agent.log` on the server for the request_id).
  - P1 `fix`: the change that removes the cause (deploy, code change with the file from phase 4, config). Only point at code if phase 4 confirmed a defect on main.
  - P2 `prevent`: what makes it visible or impossible next time (error mapping that shows the real reason, alert, contract test). Skip it if nothing specific applies.
  - Every recommendation names the concrete thing (server, route, file, build, query id) and has a `verify` check someone can run.
- **Severity:** critical = data loss, security, or many shoppers blocked. high = a widget unusable, or more than one shopper. medium = degraded with a workaround. low = cosmetic. none = no problem.

Don't write a Slack message: `finish` builds it from the verdict and the verified links (details, issue, root cause, evidence, next step, Kibana and FullStory links).

## 3. Finish

```bash
node <SKILL_DIR>/scripts/report.mjs finish <caseId>
```

## 4. Chat answer: exactly this, nothing more

```
**<verdict.keyReason>** · <severity> · <confidence>

<rca[0]>
<rca[1]>
<rca[2]>

**Evidence**
- <evidence[0].text>
- <evidence[1].text>

Dashboard: <dashboard url>
```

Only when `SLACK_WEBHOOK_URL` is set in `.env`, add one last line: "Post the Slack update?" Send with `node <SKILL_DIR>/scripts/slack.mjs <caseId> --send` only on a yes, or straight away if `SLACK_AUTO_SEND=true`.

**Draft PR** only if phase 4 returned a `prCandidate`, the cause is a CONFIRMED code defect, and the user says yes: branch `fix/<widget>-<short>`, minimal change, run that package's tests, `gh pr create --draft`, then `report.mjs merge <caseId> <file>` with `{ "pullRequest": { "url", "title", "status": "draft" } }`.
