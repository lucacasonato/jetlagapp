# Staging drill with a running game (PLAT-06, SRV-13)

The in-process version is `server/src/deploy/drill-play.test.ts`. It runs the
whole stack that `main.ts` builds. This file is the same drill on Railway
staging. It has not been run: nobody with Railway access has done it yet.

## Once

1. `railway config apply` for staging, so that the api has the `media` and
   `maps` bucket variables (`S3_*`, `MAPS_S3_*`, both with `ADDRESSING=virtual`)
   and `checkSuites` (the deploy waits for `staging-deploy-gate`).
2. Sealed variables on the staging api: `AUTH_SECRET`, `WEB_ORIGINS`, `RP_ID`
   (AUTH-02), `MAP_PIPELINE_URL` and `MAP_PIPELINE_TOKEN` if map builds are
   wanted, `MEDIA_WORKER_URL` and `MEDIA_WORKER_TOKEN` for chat files. Plain
   variables `CI_OIDC_AUDIENCE` and `CI_OIDC_GRANTS` for the deploy gate.
   GitHub: the environment `staging-deploy`, and the variables `STAGING_API_URL`
   and `CI_OIDC_AUDIENCE`. All of that is in `docs/ci-auth.md`; no deploy secret
   is stored.
3. Put a map version in the `maps` bucket under `maps/pm/<mapVersionId>/`. The
   Monaco fixture in `packages/fixtures/maps/monaco` is that layout: upload its
   files (without the `.pmtiles`) and its `<sha>.manifest.json` with any S3
   client using the bucket's credentials (`get-bucket-credentials`). The map
   version id is in the manifest.
4. Insert that version as ready for a user (it is what a published map is):
   `player_maps` and `player_map_versions` rows, or publish it through the maps
   API once the pipeline is on staging.
5. Make an admin:
   `jetlag-server admin grant --email you@example.com
   --scopes unlock,games,deploy --create`,
   then `deno task admin login --env staging`.

## The drill

1. Four accounts (staging has `IDP=dev`, so use email codes from the mail log or
   the dev issuer). One creates a room on the Monaco map version, two teams of
   two join and set ready, the host starts it
   (`POST /v1/rooms/{id}/start {"confirmed": true}`).
2. As the hider: `POST /v1/games/{id}/intents` with `StartHidingPeriod`, then
   `DeclareStation` with a station id of the map. Upload a position with
   `POST /v1/games/{id}/locations`. After the hiding period (30 min in an S
   room) the run is `seeking`.
3. As a seeker, open `wss://<api>/v1/ws`, say `hello` with the access token,
   `sub` to the game. Send `AskQuestion` (`radar.r1`). Note the last
   `(seeker_side, seq)` and the `question_deadline` (for a radar question it is
   5 minutes after the ask; reminders come at 2 min and 30 s before it).
4. `deno task deploy-gate probe --url https://<staging api>` in one terminal. It
   prints the outage as it sees it. For the server's own measurement it also
   needs a `deploy` bearer in `API_BEARER` (the access token of your admin
   session); without one it skips that.
5. Push to `main` (or `railway redeploy` the staging api). The workflow
   `staging-deploy-gate` waits for a quiet window: no `question_deadline` within
   2 minutes.
6. The seeker's socket gets `drain`, closes with 1001, and reconnects after
   `reconnectAfter` with its last seq. It must get the next seq and no repeats.
7. Check: `probe` prints the outage; `GET /admin/deploy-readiness` has
   `lastOutage`; the log line `deploy.outage` has the same number; the game's
   `question_deadline` moved by the outage and the stream has a
   `QuestionDeadlinesExtended` event; `deno task admin game replay <id>` says
   `match`, and so does `verify-geo <id>`.

Pass: no seq lost or repeated, the outage under the 05 §10.4 budget, the
deadline moved by the outage.
