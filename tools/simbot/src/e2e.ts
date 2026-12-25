// `deno task simbot:e2e`: bots play a game on a whole local stack (the api
// with its containers, as `pnpm dev:stack` starts it), which this starts for
// the run on its own ports and removes after. It needs Docker, mkcert's
// certificate (`pnpm dev:setup`) and a few minutes the first time.
// In CI this belongs in the e2e job, with a path filter on `server/`,
// `packages/rules/`, `packages/api/` and `tools/simbot/`, and a 15 minute timeout.
import { ROOT, TLS } from "../../dev-stack/src/config.ts";
import { startStack } from "../../e2e/src/run/stack.ts";
import { playGame } from "./game.ts";
import { summary } from "./report.ts";
import { connectLocal, trusting } from "./stack.ts";

const SUITE = "simbot";
/** Away from a development stack, and from the web suite's. */
const PORT_OFFSET = Number(Deno.env.get("E2E_PORT_OFFSET") ?? 10_100);

const stack = await startStack({
  suite: SUITE,
  offset: PORT_OFFSET,
  ios: false,
  android: false,
  headless: true,
  artifactsDir: `${ROOT}.local/e2e-artifacts/${SUITE}`,
});
let code = 1;
try {
  const local = connectLocal({
    apiUrl: stack.apiUrl,
    mailpitUrl: stack.mailpitUrl,
    dataDir: stack.dataDir,
    blobDir: `${ROOT}.local/e2e/${SUITE}/blobs`,
    transport: trusting(await Deno.readTextFile(TLS.ca)),
  });
  const report = await playGame({
    stack: local,
    players: Number(Deno.env.get("SIMBOT_PLAYERS") ?? 3),
    seed: Number(Deno.env.get("SIMBOT_SEED") ?? 1),
    log: (line) => console.error(`[simbot] ${line}`),
  });
  for (const line of summary(report)) console.log(line);
  code = report.ok ? 0 : 1;
} catch (error) {
  console.error(error);
} finally {
  await stack.stop();
}
Deno.exit(code);
