# Load tests (TEST-04, 05 §11.5)

`deno task load` plays many games at once against a real server and measures the
location fan-out and the WebSocket gateway against the targets of 05 §2.4 and
§11.5. Every player has a room, a WebSocket and a position that goes up every 5
seconds, and every allowed viewer's socket records what arrives.

The staging run has **not been done**. Nobody has run load against staging or
any deployed service. Everything below the "Staging" heading is the procedure
for the product owner.

## Targets

| Target                                                     | Source      | How it is checked                                                        |
| ---------------------------------------------------------- | ----------- | ------------------------------------------------------------------------ |
| 2,000 concurrent games, 6 players each (12,000 sockets)    | 05 §11.5    | `size` in the report. Smaller runs get the verdict `partial`.            |
| Fixes up: 1.2 per game per second                          | 05 §2.4     | `uplink.rate`, at least 95% of games x players / cadence                 |
| Frames down: about 6 per game per second (1 Hz per viewer) | 05 §2.4     | reported as `downlink.framesPerSecond`; delivery is checked per position |
| Fan-out p99 under 500 ms                                   | 05 §11.5    | `fanout.p99`, see below                                                  |
| Event loop lag p99 under 20 ms                             | 05 §2.4     | not measurable from outside: read `jetlag.event_loop.lag`                |
| Mailbox lag, SQLite latency, memory                        | 05 §11.5    | not measurable from outside: read the traces and metrics                 |
| Deploy gap under load                                      | 05 §11.5    | see "Deploy gap"                                                         |
| Seekers never get hider positions                          | 05 §8.2, D6 | `privacy`                                                                |

**What "fan-out p99" means here.** Position frames are coalesced to at most one
per second per socket (05 §8.3), so a position that arrives 0.2 s after the last
frame waits about 0.8 s on purpose. Send to receipt therefore sits near 0.5 s at
p50 and 1 s at p99 for any correct server, and a 500 ms target on it could never
pass. The report gives both numbers:

- `latency`: from the moment the player sends to the moment a viewer's socket
  receives it.
- `excess`: the part beyond the coalescing window,
  `arrival - max(sent, previous frame on that socket + 1 s)`. The check
  `fanout.p99` is on this number. It measures what the server adds: queueing,
  event loop lag, slow writes. The previous frame's own network delay is not
  counted, so `excess` can read a little low (by that delay, typically a few ms
  on loopback).

Other checks: every socket subscribed before the run, none dropped during it,
upload errors under 0.1%, 99.5% of positions reach every allowed viewer, the gap
between two updates of one player on one socket stays within one upload period
plus 2 s, and the server logged no warnings or errors.

**Privacy under load.** Hider positions are generated in a latitude band that no
seeker uses (43.75 against 43.73). Every item on a seeker socket is checked for
the hider team's membership ids and for that band, and every item on any socket
must belong to a player of the same game. A single hit fails the run. The checks
have counts of items checked, so a run that saw nothing cannot pass.

## The tool

```
deno task load --games 100 --duration 120                 # the real server as a child process
deno task load --stack inproc --games 4 --duration 10     # server in this process (smoke only)
deno task load --help
```

- `--stack spawn` (default) seeds a fresh data directory, starts
  `server/src/main.ts` as a child process on a loopback port and samples its CPU
  time and RSS with `ps` once a second. The server has its own process, so its
  numbers are its own.
- `--stack inproc` runs the server in the generator's process. It only shows
  that the tool works. The tiny version of it runs in `deno task check`
  (`tools/simbot/src/load/load.test.ts`, about 10 s).
- `--stack remote` is for a server that is running already (staging). See below.
- `--workers n` is the number of generator processes. The default is one per 150
  games, because one Deno process keeps its timers on time up to about that many
  games (900 sockets) on this laptop. `--workers 0` runs in the parent.
- `--uplink ws|http|mixed`: positions go up over the WebSocket `loc` frame, over
  `POST /v1/games/{id}/locations`, or half and half (default).
- `--batch 2` uploads two fixes every 10 s (the slow end of 05 §8.1) instead of
  one every 5 s.
- `--out report.json` writes the full report. The text report is printed. Exit
  code 0 is `pass` or `partial`, 1 is `fail` or `inconclusive`.

Verdicts: `pass` (every check passed at 2,000 games and 12,000 sockets),
`partial` (every check passed at a smaller size: a statement about that size
only), `fail`, `inconclusive` (a check failed while the generator's own event
loop lag p99 was over 50 ms, so the times may be the generator's fault: use more
workers or a bigger machine).

### How a game is set up

1. `load-seed` (a command of `jetlag-server`, `server/src/load-seed.ts`) makes
   accounts and lobbies directly in the database: verified users **without an
   email address** (so no mail is ever sent to them), the base game, a session
   each, and one lobby per 6 accounts with all members joined. Joining is done
   through the room service without a client network, because the API limits
   invite lookups to 100 an hour per network (`DEFAULT_JOIN_LIMITS`) and a
   generator has one network.
2. The generator makes the two teams, assigns members, sets everyone ready and
   starts the room over the API, then the hider team starts the hiding period
   (positions are shared from then on; in an S room it lasts 30 minutes, which
   is the longest a steady phase may be), then every player opens a WebSocket
   and subscribes.
3. When every generator process is ready, they all begin the steady phase at
   once. The orchestrator samples the server and probes `/healthz` once a
   second.

## Local results

Run on the development laptop (14 cores, macOS), server as a child process,
uplink `mixed`, 6 players per game, one fix per player every 5 s. The laptop was
shared with other jobs: its load average was 25 to 58 during these runs, well
over its 14 cores.

| Games | Sockets | Steady | Verdict                                | Fan-out p99 beyond 1 s window | Server CPU avg / peak | RSS           |
| ----- | ------- | ------ | -------------------------------------- | ----------------------------- | --------------------- | ------------- |
| 30    | 180     | 40 s   | partial (all pass)                     | 99 ms                         | 0.07 / 0.1 cores      | 221 -> 221 MB |
| 100   | 600     | 60 s   | partial (all pass)                     | 55 ms                         | 0.16 / 0.19 cores     | 247 -> 373 MB |
| 200   | 1,200   | 61 s   | inconclusive (fan-out p99 1,676 ms)    | 1,676 ms                      | 0.26 / 0.54 cores     | 518 -> 765 MB |
| 300   | 1,800   | 78 s   | fail, read as inconclusive (see below) | 6,878 ms                      | 0.28 / 0.45 cores     | 393 -> 561 MB |

The largest size that passed here is **100 games, 600 sockets**: 5% of the
2,000-game target. The full 2,000 games and 12,000 sockets were not tried
locally. At 200 and 300 games the checks failed, but the server used under 0.6
cores while the health probe took more than a second: it was waiting for a CPU
that the other jobs on the machine held, so the numbers say little about the
server. These two runs were taken before the tool counted a busy machine as
saturation, so the 300 game report says `fail`; the current tool reports
`inconclusive` for both. Privacy, delivery and error checks were clean at every
size (0 hider positions on seeker sockets in more than 190,000 items). The 200
game run is the one to repeat first on a quiet machine, and the staging run is
the real answer.

## Staging

Do this by hand, in this order. Do not point the tool at production: the
`--confirm-host` flag exists so that a typo cannot, and `load-seed` refuses
`APP_ENV=production`.

### Before

1. **Size the staging api like production** (05 §2.4: up to 24 vCPU / 24 GB, one
   replica). A smaller staging api measures the wrong thing.
2. Staging must have a ready map version that any signed-in user may pin:
   `player_maps.visibility` `unlisted` (or `public`) and
   `player_map_versions.status` `ready`, with its files in the maps bucket
   (steps 3 and 4 of `deploy/railway/staging-drill.md`; use `unlisted`). Note
   its `mapVersionId`.
3. Use a **staging database that holds no real users**. The load puts 12,000
   accounts, 2,000 rooms and 2,000 running games into it.
4. Pick the generator machine. 12,000 sockets and about 2,400 uploads a second
   need roughly 14 generator processes (one per 150 games). Use a machine with
   at least 16 cores and a good network, in the same region as staging if you
   can (a laptop's NAT and Wi-Fi will be the bottleneck, not the server). Raise
   the file limit (`ulimit -n 65536`). Check `uptime`: a busy machine gives
   `inconclusive`.
5. Tell whoever watches Railway. Note the time.

### Make the accounts

Sessions last 15 minutes, so do this **right before** the run, and keep the
setup (about 5 minutes for 2,000 games) plus the steady phase inside 14 minutes.
Beyond that every socket refreshes its token, and the refresh route allows 30 a
minute per network (`public.sensitive`); the run then reports failures that are
about the tokens, not the gateway. The tool refuses sessions that are about to
expire and warns when they will not last.

On the staging api container (`railway ssh` into the api service of the staging
environment; `DATA_DIR` is `/data` there):

```
jetlag-server load-seed seed --games 2000 --players 6 --run r1 \
  --map-version <mapVersionId> > /tmp/accounts.json
```

It prints `seeded 12000 accounts in 2000 rooms` on stderr and the sessions as
JSON on stdout. **The file holds live session tokens: copy it to the generator
machine over a private channel and delete it from both ends afterwards.**
(Redirecting `railway ssh ... > accounts.json` on the generator machine also
works if the CLI passes stdout through unchanged.) The seed writes to the live
database from a second process; that is what `jetlag-server admin` does too. It
takes a few minutes and a few hundred MB of write-ahead log.

### Run

```
deno task load --stack remote \
  --api-url https://<staging api host> --confirm-host <staging api host> \
  --accounts accounts.json --games 2000 --players 6 \
  --duration 600 --out load-report.json
```

Start smaller (`--games 100`, then 500, then 1000) to find a problem at a size
where it is cheap. Each size needs its own `load-seed seed` (a seed holds
`games` rooms; `--games` may be smaller than the seed's). The report is
`load-report.json`; the text goes to the terminal. Keep both with the date, the
git commit of the staging api and the numbers from Railway.

### What to watch in Railway while it runs

Service `api`, staging environment:

- CPU, memory and network graphs of the service. The run's own numbers come from
  the client side, so these are the only server CPU and memory: write down the
  peak CPU (cores), memory at the start and the end, network out.
- `jetlag.event_loop.lag` p99 (target < 20 ms), `jetlag.timer.lateness` p99,
  `jetlag.http.server.duration` by route for `realtime.ws` and
  `games.uploadLocations`, `jetlag.process.rss`. If custom metrics are not
  ingested (`deploy/railway/observability.md`), read the traces instead.
- Logs: errors and warnings. The api's log line cap is 500 lines a second; a run
  that hits it loses lines.
- Volume usage of `/data` and Litestream's replication lag.
- Mailbox lag, SQLite transaction time and the 2 s location write batch: from
  the traces of the actors and `location_samples` writes.

Fill these into the report's "not measured" lines by hand.

### Abort criteria

Stop the generator (Ctrl-C; it closes its sockets) and tell the team if any of
these happens:

- the api's CPU stays pinned at its limit for 1 minute, or memory goes over 80%
  of the limit and keeps growing;
- event loop lag p99 over 100 ms for 1 minute (5 times the target);
- more than 1% of uploads fail, or any socket is closed with 4008 (send queue
  overflow) or 1011;
- the health probe fails (`health.failures`) three times in a row;
- **any privacy violation.** One hider position on a seeker socket is a bug of
  the highest priority: stop, keep the report and the generator logs, and do not
  rerun until it is understood;
- other staging users (the team's own tests) report trouble.

### Deploy gap under load

05 §11.5 asks for the deploy gap under load (zero lost intents, 100% resume).
The tool counts reconnects, resumed subscriptions and the longest gap per socket
(`sockets.lost`, `resumed`, `longestDownMs`), so a deploy during the steady
phase is measured by the same run: with the run in its steady phase, redeploy
the staging api (`railway redeploy`, or push to `main` as in
`deploy/railway/staging-drill.md`). Expect every socket to drop and come back:
the `sockets.lost` check will fail, which is the point. Pass: `resumed` equals
`lost`, `longestDownMs` is inside the 05 §10.4 outage budget. The generator does
not send game intents (it does not play), so "zero lost intents" is the staging
drill's check, not this one.

### Clean up

Do the steps in this order: the games are found through their owners' accounts,
so end them before the accounts are deleted.

1. **End the games.** From a machine with an admin session for staging
   (`deno task admin login --env staging`, scope `games`):

   ```
   deno task admin game end-load --run r1 --env staging            # lists, ends nothing
   deno task admin game end-load --run r1 --env staging --yes      # ends them
   ```

   `--run` is the name given to `load-seed seed --run`. It is the only selector:
   the command ends the open games whose room owner is an account of that run
   (`loadtest-r1-<n>`, no email address). Games of another run, a run whose name
   starts the same (`r1-2`), and games of real accounts are never matched, and
   there is no way to ask for all games. Without `--yes` it lists what it would
   end. Each game is ended through its actor (`AbandonGame` as the host, the
   same end a host can make in the app), 200 per call, and the command repeats
   until the run is done. A game that cannot end (for instance one that never
   started) is listed with the rules' reason and the exit code is 1.

   Every call is written to `admin_audit` (kept two years): `game.end_load` with
   the run and the counts, also for a dry run, and `game.end` for each game. A
   production server answers `admin.production_refused` unless the request
   carries `--allow-production`, and the CLI refuses `--env production` without
   it as well. Do not use it on production without the product owner.

2. On the api container: `jetlag-server load-seed cleanup --run r1`. It deletes
   the accounts of the run the way account deletion does (sessions end, the user
   becomes a tombstone, the deletion job is queued and the running server
   finishes it; without `--run` it deletes every load run). Nothing is mailed,
   because these accounts have no address. After this the games can no longer be
   found by run.
3. The ended games stay in the database as past games, like any game that was
   abandoned. Their actors stay loaded until the api restarts. If staging is
   used for anything else, restore or reset the volume afterwards.
4. Delete `accounts.json` and `load-report.json` if they contain tokens (the
   report does not; the accounts file does).

## Findings that shape any load test

- Invite lookups are limited to 100 an hour per client network. The network is
  the TCP peer address (`server.ts` passes `remoteAddr`), not a forwarded
  header. Behind Railway's proxy all clients may share one network, which would
  limit real invites too: worth checking on staging.
- Refreshing is limited to 30 a minute per network, see above.
- `RealtimeGateway.publishLocations` used to visit every connection for every
  batch, which is O(connections) per fix: 12,000 sockets x 2,400 fixes a second
  was 29 million checks a second on one thread (SRV-15). The gateway now keeps
  an index from game to its subscribed sockets (`#byGame`), kept in step with
  subscribe, unsubscribe, leaving a game and closing the socket, so a batch
  visits the 6 sockets of its game.

## Fan-out benchmark (SRV-15)

`deno bench --allow-env server/src/realtime/gateway.bench.ts` fills a gateway
with real subscribed connections (100 games of 6, and 2,000 games of 6) and
times one `publishLocations` call for one uploaded fix (one position for each
side). Only the socket, the clock and the timers are stubs. Run on an Apple M4
Pro, Deno 2.9.5:

| Sockets | Scan of every connection (before) | Index (after) | Gain |
| ------- | --------------------------------- | ------------- | ---- |
| 600     | 4.2 us                            | 0.21 us       | 20x  |
| 12,000  | 92.7 us (p99 174 us)              | 0.28 us       | 330x |

At 2,400 batches a second the scan costs about 0.22 s of CPU per second, 22% of
one core at 12,000 sockets and growing with every socket. The index costs about
0.0007 s and does not depend on the number of sockets. The "before" column is
the same benchmark file run against the previous gateway. The call is a small
part of the whole cost of a fix (parsing, the location write, the frames sent):
the staging run measures that.
