# Data sources

All access is read-only. Use the case's environment (`facts.environment`); prod and non-prod have separate clusters and keys. Prod: BFF `wingcorepx-prod-usw2` (space `hosting`), API `cpanelprov-prod-usw2`. Index names are assumed to match non-prod; verify with `_cat/indices` the first time prod keys are set. Kibana goes through `scripts/es-read.mjs` (allowlist: `_search`, `_count`, `_field_caps`, `_query`, and GET of `_cat/indices`, `_cat/aliases`, `_resolve/index`, `_mapping`).

```bash
node scripts/es-read.mjs --env <prod|nonprod> <bff|api> POST '<index>/_search' '<json body>'
```

## BFF: Kibana `wingcorepx-non-prod`, space `hosting`

| Index | Contents | Key fields |
|---|---|---|
| `traces-apm-*` | APM transactions and spans for `pcx-bff` and `myh-proxy` | `service.name`, `transaction.name`, `http.response.status_code`, `trace.id`, `http.request.headers.X-Shopper-Id`, `X-Rl-Shopper-Id`, `user.id` |
| `logs-apm.error-*` | APM errors, including `UIError` from widgets | `error.exception.message`, `error.log.message`, `transaction.name`, `trace.id` |

The traces contain cookies and auth headers. Always set `_source` includes, and never return headers other than the shopper ID.

## hosting-api: Kibana `cpanelprov-non-prod`, default space

| Index | Contents | Key fields |
|---|---|---|
| `logs-gdelastic.katana.*-*`, filtered with `service: hosting-api` | Structured app logs | `msg` (`request completed`), `method`, `path`, `status`, `latency_ms`, `shopper_id`, `request_id`, `trace.id`, `level` |
| `traces-apm-*`, `logs-apm.error-*` | hosting-api OTel spans and errors | Span `GET hostagent` (`span.destination.service.resource: hostagent`), `hostagent.Client.*`, `<pkg>.Service.*` |
| `diablo-nonprod-essp-dp-*` | diablo-api request logs | `user.name` (shopper; text field, so use `match_phrase`), `_controller`, `_controller_action`, `http.response.status` |

`trace.id` is propagated from the BFF to hosting-api, so a BFF transaction and its hosting-api request share it.

## Query snippets

One trace across hosting-api spans:

```json
{ "size": 50, "_source": ["@timestamp","span.name","transaction.name","event.outcome","http.response.status_code","span.destination.service.resource","error.exception.message"],
  "query": { "term": { "trace.id": "<traceId>" } }, "sort": [{ "@timestamp": "asc" }] }
```

The same failing route across all shoppers in the last 24 hours:

```json
{ "size": 0, "query": { "bool": { "filter": [
    { "term": { "service": "hosting-api" } }, { "wildcard": { "path": "/v1/accounts/*/domains" } },
    { "range": { "status": { "gte": 500 } } }, { "range": { "@timestamp": { "gte": "now-24h" } } } ] } },
  "aggs": { "shoppers": { "terms": { "field": "shopper_id", "size": 20 } } } }
```

Health of one hosting-agent server, for every customer (the "hostagent 5xx per server" alert signal). `destination.address` on `GET hostagent` spans is the server:

```json
{ "size": 0, "query": { "bool": { "filter": [
    { "term": { "span.destination.service.resource": "hostagent" } }, { "term": { "destination.address": "<server>" } },
    { "range": { "@timestamp": { "gte": "now-24h" } } } ] } },
  "aggs": { "t": { "date_histogram": { "field": "@timestamp", "fixed_interval": "30m" },
    "aggs": { "status": { "terms": { "field": "http.response.status_code" } } } } } }
```

## FullStory: MCP, org `YKBRC` (prod)

The user ID is the shopper ID. Tool pages are at `host.godaddy.com/webhosting/cpanel/account/<accountGuid>/tools/<path>`. See `phases/phase-3-fullstory.md` for the allowed tools.

## hosting-agent

There is no Kibana index. Logs live at `/var/log/hosting-agent/hosting-agent.log` on each cPanel host, and only the security stream goes to the SIEM. Its behaviour is visible only as `GET hostagent` spans inside hosting-api traces.
