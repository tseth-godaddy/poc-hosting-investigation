# Phase 1: BFF and UI (subagent)

**Rules.** Read-only. Never quote cookies, auth headers or query strings. Tag every finding `confirmed` (you saw it in the data) or `suspected` (inference). Don't run bash; use Read and Grep. Aim for **under 8 tool calls**.

**Question:** what did the widget ask the BFF (`pcx-bff`) for, what did the customer get back, and did anything fail in the BFF itself rather than in hosting-api?

## Inputs (case directory)

1. `digest.md`: **start here.** Each failure `F<n>` already joins BFF → hosting-api → hosting-agent and lists verified Kibana queries (`q1`, `q2`, …) with hit counts.
2. Only if you need a detail the digest doesn't have, Grep (don't Read whole files):
   - `raw/bff-errors.json`: `{t, service, message, type, transaction, traceId}`. Widget crashes are `UIError`.
   - `raw/bff-transactions.json`: `{t, name, status, durationMs, traceId}`.

## Steps

1. For each failure with a BFF leg: is it **passed through** (a hosting-api failure is in the same F-group) or **BFF-only** (no API leg; BFF code, Redis, feature flags, another upstream)?
2. The BFF error message is usually the text the widget shows, such as "Cannot view domain management index - cpanel.". Report it as what the customer most likely saw (`suspected` unless FullStory confirms).
3. Call out platform noise that everyone gets (i18n 404s, Redis `enableOfflineQueue`, `gdm-eligibility` "feature not available"). Don't make it the cause without a matching route, trace or time.

## Return

Write this JSON to `<caseDir>/patch-bff.json` with the Write tool (the only file you write), then reply with one line: `patch-bff.json: <n> findings, <takeaway>`.

```json
{
  "findings": [
    {
      "title": "short, specific",
      "confidence": "confirmed | suspected",
      "category": "bff | ui | passthrough | platform-noise",
      "detail": "1–2 sentences with numbers and UTC times",
      "why": "2–3 lines: the mechanism behind it (code path, missing rollout, cPanel rule, error mapping) and why it matters",
      "evidence": [{ "source": "bff", "text": "12× 500 'Cannot view domain management index - cpanel.' 14:05–14:54 UTC", "query": "q5" }]
    }
  ],
  "analysis": {
    "layers": {
      "bff": { "status": "failing | passed-through | ok | unknown", "summary": "1–2 lines: what the BFF did for the failing action, what it returned to the UI, and whether its own code or an upstream failed", "points": [{ "text": "12× 500 on …/views/index, each after a hosting-api 501 on the same trace", "query": "q4" }] }
    }
  },
  "unknowns": [],
  "followUp": [],
  "agentNotes": { "bff": "two sentences for the correlator" }
}
```

At most 4 findings. `query` is the digest query id that shows the evidence, when there is one. `analysis.layers.bff` is the dashboard's BFF tab: up to 4 points, with numbers and UTC times.
