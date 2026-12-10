# Triage playbook (learned from real threads)

These are real cases from **#agi-hosting-unchained-alerts** (bot alerts plus engineer replies) and **#agi-hosting-feedback** (Qualtrics feedback bot), Oct 28 – Dec 10, 2026. Use them as **hypotheses**: match on the operation, the error text and the server pattern, then verify with this case's data before claiming.

Add new cases at the bottom when an investigation settles something new.

## How the team triages a hosting-agent failure

1. **Find the server.**
   - Use `facts.servers` (hostagent `destination.address`), or the server named in a `[P2] hostagent 5xx on <server>` alert.
   - A P1 `hosting-api 502s` alert doesn't name the server. The P2 that fires seconds later does, so read them together.
2. **Rule out known incidents first.**
   - An open incident, or the server offline (Case 7).
   - A **cPanel update running** on the server (Case 10).
   - A recent hosting-api deploy (the deploy bot posts in the same channel).
3. **Is the agent reachable?**
   - The symptom is **timeouts** rather than 5xx: `Client.Timeout exceeded`, `dial tcp … :9443 … i/o timeout`.
   - Check SSH, then CRM cPanel admin operations, then whether the agent listens on 9443, then whether SYNs arrive.
   - SYNs dropped while SSH and 2083 work → **Illumio policy** blocking 9443. Escalate to network-security (Case 3).
4. **Agent reachable: read the upstream UAPI error and compare sibling calls.**
   - The usual causes are on the account side: a **suspended account** (Cases 4, 9, F11), a **full disk quota** (Case 6), or a **reserved name** (Case 2).
5. **Reply in the thread** with Issue / Evidence (shopper ID, cPanel user, server, request_id, trace.id) / Likely cause / Next owner (@-mention). Link the incident or request. Close the loop; several threads were handed off with no outcome posted.

## Signals → hypotheses

| Signal in this case's data | Check | Past case |
|---|---|---|
| `serverHealth` spikes for **all** customers on one server, in a short window | cPanel update or restart on the server, an open incident, server offline | 7, 10 |
| Only this shopper fails; the server is clean for others | Account state: suspended (WHM / `/var/cpanel/accounting.log`), disk quota, reserved names | 4, 6, 9 |
| One operation fails while its sibling succeeds on the same account | The UAPI function behind each, e.g. `list_databases` pulls disk usage but `list_users` doesn't; `list_pops_with_disk` OK but `delete_pop` fails on quota | 6, 9 |
| Create fails with a 5xx burst on one server, few requests | A reserved name (`test`, `cpanel`, the username) for a DB or FTP account; may be an engineer testing | 2 |
| Timeouts on every widget for one server, no 5xx | Agent reachability on port 9443 and Illumio | 3 |
| `dial tcp … i/o timeout` to one host | Server offline; look for an incident (INC…) before investigating | 7 |
| `429` from hostagent, more than 20 in 5 minutes on one server | Client loop, retry storm, or a limiter set too low (the agent has per-account and global limiters) | rate-limit alert, Dec 10 |
| "File downloads failing" or "Slow <endpoint>" P2 that recovers within 10–60 min | Expected noise; recurs daily with no thread. Mention it only if it overlaps the customer's window | — |
| Account suspended on the host but not in our DB or entitlements | Data inconsistency; escalate to SRE. The account may still do some operations via MYH | 4 |
| Widgets reachable for a suspended account | The Tools tab is hidden for suspended accounts, but the MYH dashboard Tools card still links to the widgets | F11 |

## Alert cases (#agi-hosting-unchained-alerts)

1. **Nov 9–11, File Manager feedback.** The team wanted to watch the customer's sessions. FullStory works on `host.godaddy.com`; filter to the new tool pages.
2. **Nov 12–16, hostagent 5xx: reserved DB name.** Creating a DB named `test` fails. cPanel reserves `test`, `cpanel` and the username for DBs and FTP. Expected. The real gap is error propagation to the UI.
3. **Nov 16, P1 p95 > 15 s: Illumio.**
   - Symptoms: every widget timed out on one server (`request canceled while waiting for connection` on `:9443`). SSH and CRM admin operations worked.
   - Diagnosis: the agent was healthy and listening, but tcpdump showed SYNs dropped. Illumio was in enforced mode.
   - Fix: network-security opened 9443.
4. **Nov 19, P1 502s: suspended account.** Suspended on the host but not in our DB or entitlements. Escalated to SRE. File operations still worked through MYH.
5. **Nov 20, P1 502s: transient.** Several shoppers couldn't list mailboxes, FTP or MySQL users. GETs worked in CRM and the agent was healthy, so it was transient. Short reply: what failed, shoppers affected, how it was verified, conclusion.
6. **Nov 23, P2 hostagent 5xx: disk quota.**
   - Symptom: `delete_pop` failed while `list_pops_with_disk` succeeded.
   - UAPI error: `disk-write test failed… Disk quota exceeded`.
   - Customer-side cause; the agent and auth were fine.
7. **Nov 24, P1 5xx: server offline.** `dial tcp … :9443 … i/o timeout`. The server was offline and an incident already existed (INC6676999). Link the incident.
8. **Nov 25, P2 hostagent 5xx: mailbox quota PUT.** A single shopper. TCP connected, so the network was ruled out and the failure was at the cPanel call.
9. **Dec 8, P1 502s: MySQL on a suspended account.** The gold-standard reply.
   - `GET …/mysql/databases` returned 502 because `Mysql::list_databases` pulls disk usage, and cPanel blocks `GET_DISK_USAGE` for suspended users. `mysql/users` still returned 200.
   - Timeline from `/var/cpanel/accounting.log`: suspended Nov 23, errors Dec 7 13:49–14:06, unsuspended Dec 7 14:14, OK after.
   - Evidence: trace.id, 80× `GET_DISK_USAGE::fetch is not allowed for suspended accounts` in the agent log, and the server name.
10. **Dec 9, P1 502s: cPanel update.** `list_redirect` failed for some shoppers on server …567 while cPanel 11.134.0.86 → 11.134.0.87 was installing, which crashed uapi. A P2 on two servers fired in the same window, and it recovered within 10 minutes.

## Feedback cases (#agi-hosting-feedback)

Each Qualtrics post has a feature tag, the customer's text, a **Customer ID (a UUID, not the shopper ID)** and sometimes a **Trace ID**. Start from the Trace ID when there is one; map the Customer ID to shopper, domain, cPanel user and server.

- **F1, Dec 10, "I need to edit our htaccess file" (File Manager): discoverability.** The feature exists. FullStory showed the customer searched for the file but never opened it.
- **F2/F3, Dec 10, "put it back the old way" (File Manager): preference.** One-line reply: "No failures for this shopper in logs; the user doesn't like the new UI." cc the dev owners.
- **F4, Dec 7, "can't save changes" (File Manager): a real bug.** Reproduced by saving a 27 KB, 410-line HTML file. Ticketed P1-high. Include the file size and type from the repro.
- **F5, Dec 4, "An error occurred. Please try again." with a Trace ID (Email): not reproduced.**
  - Checked in order: hosting-agent (12/12 OK), hosting-api prod (all 200), BFF, FullStory (no error on the dashboard), and finally cPanel.
  - Three near-identical posts in 2 minutes came from the same shopper; read them together.
- **F6, Dec 4, "no emails" (Email): not reproducible.**
  - Mapped CID → shopper, domain, cPanel user, server.
  - Every layer was clean: the agent log, UAPI `list_pops_with_disk` and `list_mail_domains`, cPanel api_log and error_log.
  - Give the time window in the server's time zone.
- **F7, Dec 4, Imunify360 blocking an AI blog publisher (Redirects): a security rule.**
  - WebShield bot protection greylisted 160.79.106.x, so `/api/v1/blog-posts` got a 403 splash.
  - Fix: whitelist the **domain** (vhost), not the IP range.
- **F8, Dec 2, no drag-and-drop upload (File Manager): a feature gap.** A PR already existed (hosting-experience-ui #225). Check for existing PRs before starting work.
- **F9, Nov 29, "email will not load for 2 days": handed off with no outcome.** Post your findings in the thread.
- **F10, Nov 28, "files take hours to update" (FTP): doesn't fit the system.** There is no caching, so suspect the browser, a CDN or the client. First work out which feature the customer means.
- **F11, Nov 23, "当前无法加载 FTP 账户" (FTP): suspended account.** Translate first. The account was `abuse_suspended`, and it reached the widget through the MYH Tools card.
- **F12, Nov 21, "revert to the old format" (Email): ambiguous.** Ask which "old" they mean (old MYH or cPanel); FullStory shows their journey.
- Test posts ("Simon testing…", Oct 28) are noise.

## Feedback themes

- **"Old way" preference is the biggest theme.** Check the logs, then reply in one line if nothing failed.
- **"Feature missing" is often a feature the customer couldn't find.** Confirm the feature exists, then check FullStory for whether they tried it.
- **Account status explains many "broken" reports.** Check suspension early.
- **"Not our logs" is a valid result.** Name each layer checked and what it returned.

## Reply format

```
Issue: <what failed, for whom: shopper / cPanel user>
Evidence: <counts, endpoint, request_id, trace.id, server, agent/UAPI error, FullStory moment>
Likely cause: <one line; customer-side vs platform>
Next: <owner @-mention, incident/request link, or "no action: preference/transient">
```
