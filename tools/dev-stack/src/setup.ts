import { COMPOSE_FILE, TLS, TLS_DIR } from "./config.ts";
import { capture, commandExists, run } from "./proc.ts";

export interface SetupOptions {
  /** Don't touch the system trust store (`mkcert -install`). */
  skipTrust: boolean;
  /** Don't pull the container images, and don't need Docker. */
  skipImages: boolean;
}

/**
 * One-time setup (05 §17.3): installs the mkcert root CA into the system and
 * browser trust stores, creates the localhost certificate and pulls the
 * container images (`skipImages`: only the certificate). Honours `CAROOT`, so a different CA directory can be used.
 */
export async function setup(options: SetupOptions): Promise<void> {
  for (const tool of options.skipImages ? ["mkcert"] : ["docker", "mkcert"]) {
    if (!await commandExists(tool)) {
      throw new Error(`${tool} is not installed (see mise.toml and README)`);
    }
  }

  if (options.skipTrust) {
    console.log("skipping mkcert -install (--skip-trust)");
  } else {
    console.log("installing the mkcert root CA (may ask for your password)");
    await run("mkcert", ["-install"]);
  }

  await Deno.mkdir(TLS_DIR, { recursive: true });
  await run("mkcert", [
    "-cert-file",
    TLS.cert,
    "-key-file",
    TLS.key,
    "localhost",
    "127.0.0.1",
    "::1",
  ]);
  // Development-only key. The S3 container reads it through a bind mount and
  // may run as another user.
  await Deno.chmod(TLS.key, 0o644);
  const caRoot = await capture("mkcert", ["-CAROOT"]);
  await Deno.copyFile(`${caRoot}/rootCA.pem`, TLS.ca);
  console.log(`certificate and CA written to ${TLS_DIR}`);

  if (options.skipImages) {
    console.log("skipping the image pull (--skip-images)");
  } else {
    console.log("pulling container images");
    await run("docker", [
      "compose",
      "-f",
      COMPOSE_FILE,
      "pull",
    ]);
  }
  console.log("setup done");
}
