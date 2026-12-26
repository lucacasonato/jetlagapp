# Runbook: `api` under attack

05 §13 S4, security review F-14. Read the whole page once before an incident.

## Know this first

- Railway's **Under Attack Mode** shows each new visitor a browser check before
  a request reaches the service. The check is only shown to browser navigations
  (`GET` with `Accept: text/html`). Railway's docs say API calls "are turned
  away instead, so protecting a domain that serves only an API blocks all of its
  traffic." The `api` domain serves only the API. **Turning it on takes the game
  down for every app and web client.** It is the last resort, for a flood that
  has already taken the service down or is about to. Prefer the levers in "Our
  own levers" first.
- It is a Railway setting per service and environment. It is **not in the IaC**,
  so it is not drift-checked and it does not turn itself off. Always pass
  `--duration`.
- The CDN is off for `api` and must stay off (`iac-drift.md`). A CDN would not
  absorb API traffic, and it would cache responses.
- We have no other WAF rules to tune: Railway's WAF has Under Attack Mode and
  nothing else we use. There is no IP block list on Railway for us to edit.

## Recognise an attack

Any of these, for more than a few minutes, with no deploy or game start behind
it:

- The Railway dashboard for `api` (05 §9.2 panels) shows requests per second
  several times the normal level, or CPU and memory climbing together.
- `jetlag.event_loop.lag` and `jetlag.timer.lateness` rising. Timer lateness
  makes game timers late, so this is the symptom that hurts players first.
- `/readyz` slow or failing (the deploy monitor pages on it).
- Many `auth.rate_limited` log lines:
  `logs{service=api @event=auth.rate_limited}`. Rate-limited calls answer `429`
  (`rate_limit.exceeded`). A few are normal.
- A Postmark alert, a bounce spike, or a bill alert from Postmark: email-code
  sends are the costly route (below).
- The pager relay (`tools/pager-relay`, `observability.md`) fires for a Railway
  monitor or volume alert.

Check first that it is not us: a deploy just finished, or a game just started
with many players (a burst of reconnects looks like a flood).
`GET
/admin/deploy-readiness` shows the last deploy outage.

## Our own levers

These are built in and need no action. Know them so you can tell if they hold.

| Control                 | Setting                                                                                                                                                                     | Where                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Route rate limits       | `public.default` 120/min, `public.sensitive` 30/min, `user.default` 240/min. Per user, or per client address when signed out.                                               | `server/src/auth/rate.ts` (SRV-02, AUTH-02) |
| Email code sends        | Per address 3 per 15 min and 10 per day; per /24 30 per hour; per device 10 per hour. A proof of work or attestation per send. Global breaker (default 600 per hour).       | `server/src/auth/email.ts`, `send-guard.ts` |
| Email verify attempts   | Per address 10 per hour; per network 30 per hour.                                                                                                                           | `server/src/auth/email.ts`                  |
| Client error reports    | 30/min per device, 300/min per /24, 64 KB body, sampling above 1000/min per fingerprint.                                                                                    | `observability.md`, PLAT-09                 |
| Client address          | Taken from `X-Forwarded-For`, `TRUSTED_PROXY_HOPS` entries from the right (default 1 behind Railway). Wrong value = every client shares one limit, or limits can be dodged. | `server/src/api/handler.ts`, `config.ts`    |
| Limits survive restarts | Windows are kept in SQLite, so a restart does not reset them.                                                                                                               | `server/src/auth/rate.ts`                   |

Email sends also need a proof of work (web) or a device attestation (native),
and a global circuit breaker stops all sends when too many mails go out: by
default 600 in an hour, then 30 minutes closed. When it trips, the api logs
`auth.send_breaker_open` at level `error` (alert on it) and answers
`auth.sends_paused` (503). It closes by itself. Details, variables and how to
close it early: `docs/email-send-abuse.md`. A flood that stays below the
breaker's threshold is not stopped by it: lower `EMAIL_BREAKER_MAX`, or as the
manual stop deactivate the server token of that environment in the Postmark
dashboard (sign-in codes stop, nothing else does). Do not rotate the token as a
variable during an incident: that redeploys `api`, which is an outage.

The per-address, network and device limits are constants. Tightening them needs
a code change and a deploy through the deploy gate. The breaker and the
proof-of-work difficulty are variables (`docs/email-send-abuse.md`), and
changing a variable redeploys `api` too.

## Steps

1. **Confirm** with the signals above. Note the time. Do not log addresses or
   tokens in the incident notes.
2. **Tell the product owner** (the only person on call). The pager relay may
   already have. Nobody else needs telling unless user data may have been
   exposed. No breach process is written yet, so say so to the product owner.
3. **Email abuse?** Deactivate the Postmark server token for the environment
   (above). Check Postmark's activity for the sending pattern.
4. **Resource exhaustion, not just 429s?** Check `railway logs` and metrics for
   `api`. If the process is restarting, the healthcheck `/readyz` fails and
   Railway restarts it (up to 10 times, `restartPolicyMaxRetries`).
5. **Still down or about to be: turn on Under Attack Mode, with a duration.**
   Link the environment first
   (`railway link --project jetlagapp --environment
   <staging|production>`):

       railway waf under-attack enable --service api --duration 1h
       railway waf under-attack status --service api

   Expect all API traffic to fail while it is on, including legitimate players.
   Games in progress stall. Tell the product owner before doing this in
   production, unless the service is already down.
6. **Ask Railway.** If the flood is volumetric and Under Attack Mode does not
   help, open a support thread with Railway. Give the service, environment, time
   window and what you see.
7. **Watch** error rate and event-loop lag for 15 minutes after traffic returns.

## Turn it off and roll back

- Under Attack Mode: it ends after `--duration`. To end it early:

      railway waf under-attack disable --service api

  Then `status` must show it off.
- A bad deploy that looks like an attack: use Railway's rollback to the previous
  deployment (dashboard, `api`, Deployments, the previous one, Rollback). `api`
  has a volume, so the old deployment stops before the new one starts: expect
  one more short outage, about the same as a deploy (05 §10.4). Migrations are
  expand-only, so the previous version still runs on the migrated database.
- A variable you changed during the incident (a rotated token,
  `TRUSTED_PROXY_HOPS`): set the old value back. Each change redeploys `api`.
- The deploy gate: while an attack is on, merges to `main` still make Railway
  deploy staging after the gate. Hold merges, or run the gate's `skip` only for
  a real fix.

## After

- Write down what happened, the time window and what worked, in the incident
  notes (no user data).
- If a limit was too loose, open a task to change the constant. If the email
  breaker would have helped, push F-06.
- Check `railway config plan` (run the "IaC drift" workflow). A change made in
  the dashboard during the incident will show as drift. Put it in `railway.ts`
  or revert it.
