# Mail through Brevo (SRV-14, SRV-14b)

`api` sends sign-in codes, magic links and account mail with `MAIL=brevo`
(`server/src/drivers/mailer-brevo.ts`). It calls Brevo's transactional API
(`POST https://api.brevo.com/v3/smtp/email`, no SDK). Brevo is a French company
and the mail path stays in the EU (plan §13). `railway.ts` sets `MAIL=brevo` in
staging and production. The API key and the sender are set by hand, because the
key is a secret and the domain isn't bought yet.

`api` refuses to start with `MAIL=brevo` and no `BREVO_API_KEY` or `MAIL_FROM`.
**Rollout order:** set both variables on the `api` service of an environment
**before** you apply this version of `railway.ts` to it. Staging first. If you
apply `railway.ts` first, the deploy fails its healthcheck, and the previous
deploy keeps serving. This replaces the Postmark setup: the old
`POSTMARK_SERVER_TOKEN` and `POSTMARK_MESSAGE_STREAM` variables are no longer
read. Delete them from both environments, and close the Postmark account once
Brevo works.

| Variable        | Where        | Value                                                                                              |
| --------------- | ------------ | -------------------------------------------------------------------------------------------------- |
| `MAIL`          | `railway.ts` | `brevo`                                                                                            |
| `BREVO_API_KEY` | by hand      | A Brevo API key (`xkeysib-...`) for that environment. Sealed.                                      |
| `MAIL_FROM`     | by hand      | `JetLag <noreply@mail.<your domain>>`. The domain must be authenticated. Name up to 70 characters. |

## Steps for the product owner

Do 1 to 4 once. Do 5 and 6 once for staging and once for production.

1. **Brevo account.** Sign up at brevo.com with a company address and pick the
   EU as your country. A new account goes through a validation step (Brevo may
   ask what you send and to whom). Until it passes, the API answers
   `account_under_validation` and `mail.failed` shows in the `api` logs. Pick a
   plan with enough transactional mail: the free plan has a daily limit, and an
   exhausted quota answers `402 not_enough_credits`.
2. **Authenticate the sending domain.** Settings, Senders, Domains & Dedicated
   IPs, Domains, Add a domain. Use a subdomain such as `mail.<your domain>`, so
   mail DNS stays apart from the website. Brevo then lists the records to add at
   your DNS host. Copy each exactly as Brevo shows it:
   - **Brevo code**: a `TXT` record on the domain with a value starting
     `brevo-code:`. It proves you own the domain.
   - **DKIM**: the records Brevo shows (at the time of writing two `CNAME`
     records, `brevo1._domainkey.<domain>` and `brevo2._domainkey.<domain>`;
     older setups use a `TXT` at `mail._domainkey.<domain>`).
   - **DMARC**: a `TXT` record at `_dmarc.<domain>`, for example
     `v=DMARC1; p=none; rua=mailto:<an inbox you read>`. Brevo checks that it
     exists. Tighten to `quarantine` once reports look clean. If the sending
     domain is a subdomain and the parent has a DMARC record, the parent's
     policy applies and you only need to add this one if you want separate
     reports.

   Click Authenticate in Brevo. DNS can take up to a day. Add `noreply@<domain>`
   as a sender too (Senders) if Brevo asks for one. `MAIL_FROM` must use this
   domain.
3. **Turn off tracking.** Brevo can't switch tracking off per message through
   the API. The only per-message option is an Enterprise-only switch for the
   open pixel, and there is none for links. So it is an account setting, and
   **this step is required**: with tracking on, Brevo rewrites the magic link to
   a redirect through its own domain and adds an open pixel to a message that
   holds a sign-in code. In Brevo: Transactional, Settings (Configuration),
   Tracking. Turn off both "open tracking" and "click tracking" for
   transactional email. Labels move between dashboard versions; if you can't
   find them, ask Brevo support to disable both for the account's transactional
   mail. If the account also sends marketing campaigns, its tracking is a
   separate setting and unaffected.
4. **Check tracking is off.** After step 6, request a sign-in code for an
   address you own and view the message source. The link must be the plain
   `https://...` link of the app, with no Brevo domain in it, and the HTML must
   have no 1x1 `<img>`. If either is there, step 3 isn't done.
5. **Create an API key.** Settings (your name, top right), SMTP & API, API Keys,
   Generate a new API key. Name it `jetlag-staging` or `jetlag-production`. Use
   one key per environment, so you can revoke staging's alone. Brevo shows the
   key once. As far as we know Brevo v3 keys can't be limited to transactional
   email only: a key can use every API of the account. If the dashboard offers
   scopes or permissions for keys, choose transactional email (sending) only. If
   not, the sealed variable, a separate key per environment, and rotation are
   the protection. Don't keep marketing contact lists in an account whose key
   sits on a server if you can avoid it.
6. **Set the variables** on `api` in each environment. In the Railway dashboard:
   project `jetlagapp`, the environment, `api`, Variables, add `BREVO_API_KEY`,
   then use Seal on it. Add `MAIL_FROM` the same way (it needn't be sealed). Or,
   with the CLI, for `MAIL_FROM` only:

   ```sh
   railway link --project jetlagapp --environment staging
   railway variables --service api --set "MAIL_FROM=JetLag <noreply@mail.example.com>"
   ```

   Don't put the key in a shell history or in `railway.ts`. Paste it in the
   dashboard. A sealed value can't be read back, only replaced.
7. **Apply and check.** Plan `railway.ts` and apply it, then watch the deploy
   reach `/readyz`. Request a sign-in code for an address you own. In Brevo,
   Transactional, Logs shows the message and its delivery state.

### IP restriction

Brevo can limit an account's API keys to listed IP addresses (Security,
Authorised IPs). Railway's outbound addresses are not fixed, so a restriction
would block `api` whenever its egress address changes, and the failure shows as
`403 permission_denied` with `mail.failed` in the logs. Leave the restriction
off. If you ever want it, Railway needs static outbound IPs for `api` first:
list those addresses in Brevo, then turn the restriction on.

## Behaviour

- One message goes to exactly one plain address. The address is checked before
  anything is sent. No cc, bcc, tags, templates or attachments.
- A text-only message gets a minimal HTML part with the text escaped, because
  Brevo requires HTML content.
- A network error, a timeout, `408`, `429` or a `5xx` is retried twice (waits of
  250 ms and 500 ms). The driver sends no idempotency key, so a request that
  timed out after Brevo accepted it can send twice.
- Only `201` with a `messageId` counts as sent. Any other `2xx` (`202` means
  scheduled, which we never ask for) is not retried: we can't tell whether the
  message went out, and a retry could send it twice. It logs `mail.failed` with
  reason `bad_response`.
- A `400` whose text is about the recipient is permanent. The server logs
  `mail.recipient_rejected` with a keyed hash of the address. Which `400`s name
  the recipient is a best guess from Brevo's message text. A wrong guess only
  changes the log event.
- A bad key (`401 unauthorized`), no credits (`402`), a blocked IP or missing
  permission (`403`), an account still in validation, an unauthenticated sender
  or any other `4xx` is permanent and logs `mail.failed` at error level with
  Brevo's plain error code (for example `unauthorized`). Nothing will go out
  until someone acts. Check the key, `MAIL_FROM`, the domain's status and the
  plan in Brevo.
- Logs and error messages never carry addresses, codes, links, the key or
  Brevo's error text (it can quote the address).
- Brevo accepts mail to an address on its blocklist (hard bounce, spam
  complaint, unsubscribe) and, we believe, answers `201` and drops it, so a
  blocked recipient doesn't show up as an error in `api`. It shows in Brevo's
  Transactional, Logs as blocked. To send to that address again, remove it from
  the blocklist (Contacts, Blocklist). Bounce webhooks are not wired.
- Rotating the key: create a new one in Brevo, replace the sealed variable (this
  redeploys `api`), then delete the old key.
