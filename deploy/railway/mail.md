# Mail through Postmark (SRV-14)

`api` sends sign-in codes, magic links and account mail with `MAIL=postmark`
(`server/src/drivers/mailer-postmark.ts`). `railway.ts` sets `MAIL=postmark` and
`POSTMARK_MESSAGE_STREAM=outbound` in staging and production. The token and the
sender are set by hand, because the token is a secret and the domain isn't
bought yet.

`api` refuses to start with `MAIL=postmark` and no `POSTMARK_SERVER_TOKEN` or
`MAIL_FROM`. Set both variables **before** you apply this version of
`railway.ts` to an environment, or the next deploy fails its healthcheck.

| Variable                  | Where        | Value                                                               |
| ------------------------- | ------------ | ------------------------------------------------------------------- |
| `MAIL`                    | `railway.ts` | `postmark`                                                          |
| `POSTMARK_MESSAGE_STREAM` | `railway.ts` | `outbound` (Postmark's default transactional stream)                |
| `POSTMARK_SERVER_TOKEN`   | by hand      | The Server API token of that environment's Postmark server. Sealed. |
| `MAIL_FROM`               | by hand      | `JetLag <noreply@mail.<your domain>>`. The domain must be verified. |

## Steps for the product owner

Do this once for staging and once for production. Use two Postmark servers, so a
staging mistake cannot touch production's sending reputation or token.

1. **Postmark account.** Sign up at postmarkapp.com. A new account is in test
   mode: it only delivers to addresses on the sender's own domain until Postmark
   approves the account. Ask for approval (Account, then request approval)
   before the first real sign-in.
2. **Create the servers.** Servers, Create server: `jetlag-staging` and
   `jetlag-production`, both with the Live type. Each server has a transactional
   stream with id `outbound`. Don't send sign-in mail through a broadcast
   stream.
3. **Verify the sending domain.** Sender Signatures, Domains, Add domain. Use a
   subdomain such as `mail.<your domain>`, so mail DNS stays apart from the
   website. Postmark then shows two records. Add them at your DNS host:
   - **DKIM**: a `TXT` record at `<selector>._domainkey.mail.<your domain>` with
     the `k=rsa;p=...` value Postmark shows. The selector looks like
     `20261224120000pm`. Copy it exactly.
   - **Return-Path**: a `CNAME` record at `pm-bounces.mail.<your domain>`
     pointing to `pm.mtasv.net`. It makes bounces align with your domain for SPF
     and DMARC, and lets Postmark handle them.

   Click Verify on both. DNS can take up to a day. Both the staging and the
   production server can sign with the same domain, or use `mail-staging.` for
   staging.
4. **Add a DMARC record** if the domain has none: a `TXT` record at
   `_dmarc.<your domain>` with
   `v=DMARC1; p=none; rua=mailto:<an inbox you
   read>`. Tighten to
   `quarantine` once reports look clean.
5. **Copy the Server API token.** Server, API Tokens. It's shown in the
   dashboard; treat it as a password.
6. **Set the sealed variables** on `api` in each environment. In the Railway
   dashboard: project `jetlagapp`, the environment, `api`, Variables, add
   `POSTMARK_SERVER_TOKEN`, then use Seal on it. Add `MAIL_FROM` the same way
   (it needn't be sealed). Or, with the CLI:

   ```sh
   railway link --project jetlagapp --environment staging
   railway variables --service api --set "MAIL_FROM=JetLag <noreply@mail.example.com>"
   ```

   Don't put the token in a shell history or in `railway.ts`. Paste it in the
   dashboard. A sealed value can't be read back, only replaced.
7. **Apply and check.** Plan `railway.ts` and apply it, then watch the deploy
   reach `/readyz`. Request a sign-in code for an address you own. In Postmark,
   Activity shows the message and its delivery state.

## Behaviour

- Open and link tracking are off, so the magic link is not rewritten.
- A network error, a timeout, `429` or a `5xx` is retried twice (waits of 250 ms
  and 500 ms). Postmark has no idempotency key, so a request that timed out
  after Postmark accepted it can send twice.
- `InactiveRecipient` (406) and `Invalid email` (300) are permanent: no retry.
  Postmark makes an address inactive after a hard bounce or a spam complaint.
  The server logs `mail.recipient_rejected` with a keyed hash of the address. To
  send to that address again, reactivate it in Postmark (Suppressions).
- A bad token, an unverified sender or any other `4xx` is permanent and logs
  `mail.failed` at error level. Nothing will go out until someone acts. Check
  the token, `MAIL_FROM` and the domain's status in Postmark.
- Logs never carry addresses, codes, links or Postmark's error text (it quotes
  the address).
- Bounce webhooks are not wired. Hard bounces show up as `InactiveRecipient` on
  the next send to that address, and in Postmark's Activity.
- Rotating the token: create a new one in Postmark, replace the sealed variable
  (this redeploys `api`), then delete the old token.
