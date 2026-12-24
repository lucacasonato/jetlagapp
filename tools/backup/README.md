# backup

Backups and the restore drill (05 §3.1, §10.7). Three layers:

1. **Litestream** replicates `main.db` and `ephemeral.db` to the private
   `backups` bucket. The `api` image starts through
   `deploy/railway/start-api.sh` (restore if a file is missing, then
   `litestream replicate -exec`). Config: `deploy/railway/litestream.yml`.
   Snapshots daily, kept 14 days.
2. **Railway volume backups** on the `api` volume: daily, weekly, monthly. Set
   in `deploy/railway/railway.ts` (`backupSchedules`).
3. **Nightly off-Railway copy**: the `backup` cron service (02:30 UTC) runs
   `jetlag-backup nightly`. It restores the Litestream replicas into its own
   scratch disk, checks them, `VACUUM INTO`s `main.db`, encrypts it with age and
   uploads it to an S3-compatible bucket with a manifest (state hash, sizes).
   Copies older than 30 days are removed, but the newest three always stay.
   `ephemeral.db` is not copied off-site: it holds location samples and outboxes
   with short retention.

The nightly job restores from the replica instead of reading the volume (a
Railway volume can be mounted by one service only). So every night it also
proves the replica restores.

## State hash

`jetlag-backup hash <db>` hashes the schema, `user_version` and every row (rows
sorted by all columns), so it is the same for a restored file, a `VACUUM INTO`
copy and the live file, whatever the page layout. A restore is correct when the
hash equals the source's.

## Commands

```sh
deno task backup hash /data/main.db
deno task backup keygen                 # new age identity; keep it OFF the server
deno task backup drill --live-dir /data --wait 30
deno task backup drill --expect main=<hash>
deno task backup drill --offsite        # newest off-site copy; needs AGE_IDENTITY_FILE
deno task backup nightly
deno task backup:e2e                    # local S3 + real litestream, see below
```

`drill` restores into a temporary directory (`--scratch`, `--keep` to inspect),
runs `integrity_check` and `foreign_key_check`, opens the copy with the server's
own migrations, checks that every game's event log is 1..n, and compares hashes.
Exit code 1 on any failure. `--wait` retries a mismatch to allow for replication
lag (about 1 s).

## Environment

Litestream (set on `api` and `backup` from the `backups` bucket's reference
variables): `LITESTREAM_ENDPOINT`, `_BUCKET`, `_REGION`, `_ACCESS_KEY_ID`,
`_SECRET_ACCESS_KEY`, `_FORCE_PATH_STYLE`, plus `DATA_DIR`. `LITESTREAM_BIN` and
`LITESTREAM_CONFIG` default to `litestream` and `/etc/litestream.yml`.

Off-site target (`backup` service only). Set all of these or none:

| Variable                                         | Meaning                                              |
| ------------------------------------------------ | ---------------------------------------------------- |
| `OFFSITE_S3_ENDPOINT`, `_BUCKET`, `_REGION`      | the provider's S3 endpoint                           |
| `OFFSITE_S3_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` | write credentials for that bucket (sealed variables) |
| `OFFSITE_S3_PATH_STYLE`                          | `false` for virtual-hosted style; default path style |
| `OFFSITE_S3_PREFIX`                              | default `<APP_ENV>/`                                 |
| `OFFSITE_AGE_RECIPIENTS`                         | comma-separated `age1...` public keys                |
| `OFFSITE_RETENTION_DAYS`                         | default 30                                           |
| `OFFSITE_S3_CA_FILE`                             | PEM of a private CA (local stack only)               |

With none set, the job still does the restore check, logs a warning, and exits 0
outside production and 1 in production.

TODO(PLAN Q21): choose the off-Railway EU provider, create a bucket and a
write-only key, run `keygen`, keep the identity in the team password manager
(two copies, never on Railway), and set the variables above on `backup` in
production (and staging if wanted).

## Account deletion and backups (05 §5.6)

Deleting an account removes its personal data from `main.db`, `ephemeral.db` and
the media bucket at once (`server/src/auth/data-inventory.ts` lists what happens
to every column). Backups are copies of the past, so they still hold the account
until they expire. The media bucket is not backed up, so no file outlives the
deletion job.

| Copy                           | Holds a deleted account for at most |
| ------------------------------ | ----------------------------------- |
| Litestream replica (`backups`) | 14 days (snapshot retention)        |
| Railway volume backup, daily   | 6 days                              |
| Railway volume backup, weekly  | 27 days                             |
| Railway volume backup, monthly | 89 days                             |
| Off-Railway nightly copy (age) | 30 days (`OFFSITE_RETENTION_DAYS`)  |

The longest wait is 89 days, the monthly volume backup. The deletion email says
"within three months" for that reason. Changing a retention above means changing
that sentence in `messages/en/account.json`.

**After any restore, deletions must be applied again.** A restored file may
contain accounts that were deleted after the backup was taken. Before the
restored server takes traffic, delete every user whose deletion is newer than
the backup. The ids are in the `account.deleted` log lines (`userId` only, no
personal data), which Railway keeps for 30 days. The `security_audit` rows of
kind `account.deleted` in the live database are lost with it, so they cannot
serve as the list.

Known gap: a restore from the monthly volume backup (30 to 89 days old) can miss
deletions that fell out of the log window. Closing it needs a list of deleted
ids kept outside the database, for example an append-only object in the
`backups` bucket. The ids are pseudonyms and hold no personal data.

## Runbooks

**Volume lost or corrupted.** Railway volume backup: restore it from the
dashboard (new volume, redeploy). Or Litestream: attach an empty volume and
deploy `api`; `start-api.sh` restores both files before the server starts. Check
the result with `drill --live-dir` from the `backup` service or `hash` on both
sides.

**Railway project lost.** Recreate from `deploy/railway/railway.ts`. If the
`backups` bucket survived, Litestream restores on first start. Otherwise take
the newest object under the off-site prefix, decrypt it, and put it at
`$DATA_DIR/main.db` on the new volume:

```sh
AGE_IDENTITY_FILE=key.txt OFFSITE_...=... deno task backup drill --offsite --keep --scratch ./restored
# then copy ./restored/main.db to the new volume before starting the server
```

**Point in time.**
`litestream restore -config /etc/litestream.yml -timestamp
<RFC3339> -o <path> /data/main.db`
(within the 14 day snapshot window).

## Local end-to-end check

Needs Docker, `pnpm dev:setup` done, and the Litestream binary on `PATH` (or
`LITESTREAM_BIN`). With the local S3 up (`pnpm dev:stack`, or
`docker compose up s3`):

```sh
deno task backup:e2e
```

It replicates a seeded database while writing to it, runs the drill with a
live-file comparison, runs `nightly` into a second bucket, restores the
encrypted copy and checks all hashes match. It is not part of `check:test`
because it needs Docker and the binary.

## Limits

The off-site upload is a single PUT held in memory, up to 5 GiB. Past that it
needs multipart and streaming; `main.db` is far below that at launch scale.
`VACUUM INTO` only works in a process with `--allow-all` (Deno disables ATTACH
otherwise), so the image compiles this tool with `-A`. Under restricted
permissions, as in `deno test`, `snapshot.ts` falls back to SQLite's online
backup, which is consistent but not compacted.
