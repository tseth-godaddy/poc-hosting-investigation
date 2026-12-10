# Known patterns (hypotheses, verify before asserting)

For the real past cases behind many of these (suspended accounts, disk quota, cPanel updates, Illumio, offline servers, feedback types), see `triage-playbook.md`.

Each row is something seen before. Treat it as a hypothesis, run the check, and only then put it in a finding.

| Signal | Possible meaning | Verify by |
|---|---|---|
| hosting-api 502 with `cPanel operation failed (code=upstream_error …)` and a `GET hostagent` span → 502 | hosting-agent got an error back from cPanel UAPI. The real reason is on the host | `traceChains[].failedSpans` ends in `GET hostagent` with status 502. Then: did other operations on the same agent succeed in the same minutes? If so, the problem is operation-specific, not connectivity. The real error needs `hosting-agent.log` on the host (grep the `request_id`) |
| Every operation for an account fails from one moment on, including list views | Agent or host down, cPanel account suspended, or credentials rotated | Check other routes for the same account at the same time; `blastRadius` across shoppers on the same host; diablo-api for account status |
| Mutation succeeds on one domain, fails on others | Domain-specific cPanel state (addon vs. main domain, DNS not pointed, missing vhost) | `writes` per domain, success vs. failure. Is the succeeding domain a different type (for example a temporary or smoke domain)? |
| BFF error `Stream isn't writeable and enableOfflineQueue options is false` | BFF Redis connection dropped. Platform-wide, usually on config or feature-flag routes | Does it hit the widget's own route? Usually noise for widget failures |
| BFF `GET /api/i18n/package` 404 | Missing translation bundle. The UI falls back to keys | Platform noise unless FullStory shows raw message keys on screen |
| `gdm-eligibility` "This feature is not available" | Feature gate for the shopper | Noise unless the customer reported the feature missing |
| myh-proxy `/api/ssl/credits` 500 | SSL credits upstream failing | Matters only for SSL widget complaints |
| Many retries of the same view within minutes, then diablo `generate_login_url` | The customer gave up and went to legacy cPanel | FullStory exit page, or the time gap between the last failure and the SSO call |
| AutoSSL views (`autossl/excluded-domains`, `pending`, `domains`) all 502 | AutoSSL is not enabled or not provisioned on the account's cPanel | Agent error text. Do other SSL routes on the same account work? |
| 400 on POST or PATCH | Validation or contract mismatch between widget and API | The request's error message in `raw/api-errors.json`. Should the UI have blocked the input? |
| UIError in BFF APM errors | A widget crashed inside an error boundary | `raw/bff-errors.json` with type `UIError`, plus the culprit; FullStory console errors at the same time |
| Rage clicks on a toggle or button with no network call | Disabled or broken button, or a missing handler | FullStory events show no matching request in the BFF lane |
