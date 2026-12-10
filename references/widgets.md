# Widgets: how the layers connect

**Nothing about specific widgets is hard-coded in this skill.** `scripts/catalog.mjs` derives the catalog from the repos in `HOSTING_WORKSPACE`, and caches it in `.cache/catalog.json`. It rebuilds automatically whenever the HEAD of `hcx-micro-cpanel`, `hosting-experience-ui`, `pcx-bff-api`, `hosting-api` or `hosting-agent` moves. When a new widget ships in those repos, it appears in the next investigation without any change here.

```bash
node scripts/catalog.mjs           # table of every widget and its code path
node scripts/catalog.mjs --json    # full catalog
```

## The chain the scanner follows

| Step | Where | What links it to the next layer |
|---|---|---|
| 1. Tools page entry | `hcx-micro-cpanel/src/utils/toolsPage.ts` | `id` (e.g. `db_all`), `eid` (click event `hosting.myh.cPanel.account.tools.<eid>.click`), `path: 'tools/<x>'` (prod URL `host.godaddy.com/webhosting/cpanel/account/<guid>/tools/<x>`) |
| 2. Shell component | `hcx-micro-cpanel/src/components/account/*.tsx` | `useToolsBreadcrumbs(…, '<id>')` names the tool. `<ComponentLoader library="@partners/<name>">` names the widget library |
| 3. Widget app | `hosting-experience-ui/apps/<app>` | `package.json` `name` equals the library. Calls to `/api/hosting/<prefix>/…` give the BFF prefix |
| 4. BFF | `pcx-bff-api/apps/bff/src/router/hosting/<prefix>/`, `controllers/hosting/<prefix>/`, `services/hosting/<prefix>*.ts` | `/v1/accounts/${id}/<resource>` strings, directly or through shared clients such as `services/hosting-api/hosting-api-client.ts`, give the hosting-api resource |
| 5. hosting-api | `hosting-api/cmd/api/server/router*.go` | `shopper.METHOD("/accounts/:identifier/<resource>…", r.handlers.<Group>.<Fn>)`. The group maps to `internal/<package>` |
| 6. hosting-agent | `hosting-agent/` (not yet in the catalog) | The hosting-api span `hostagent.Client.<Op>` names the agent operation; the agent calls cPanel UAPI. Search for the operation name |

## Request path at runtime

```
widget (hosting-experience-ui) ── /api/hosting/<prefix>/:productType/:resourceUid/{views,actions}
  → BFF (pcx-bff) — error text like "Cannot <verb> <thing> - cpanel." · UI crashes reported as APM "UIError"
  → hosting-api /v1/accounts/{account}/<resource> — handler → service → internal/hostclient (span "GET hostagent", destination.address = server)
  → hosting-agent on the cPanel server (:9443) → cPanel UAPI
       logs only in /var/log/hosting-agent/hosting-agent.log on that server
```

Legacy cPanel SSO and account data go through **diablo-api**. `AccountsController#generate_login_url` means the customer opened cPanel directly.

## When the catalog misses something

- A route no widget owns on main is named by its hosting-api resource (`stats`, `server`, `addon_domains`, `domains`) or BFF prefix. Either it's shared, or the widget isn't on the tools page on main yet (only on a branch).
- Grep the route in `hosting-api/cmd/api/server/router*.go` and in the BFF routers to find the owner.
- Report gaps in `agentNotes.code` so the scanner can be extended.
