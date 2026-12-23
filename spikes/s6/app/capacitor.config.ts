import type { CapacitorConfig } from "@capacitor/cli";
import { readFileSync } from "node:fs";

// SPIKE S6: the NAT-01 config plus the LiveUpdate plugin block.
const config: CapacitorConfig = {
  appId: "dev.lcas.jetlagapp",
  appName: "Jet Lag",
  webDir: "www",
  ios: { path: "../ios" },
  experimental: { ios: { spm: { swiftToolsVersion: "6.0" } } },
  android: { path: "../android" },
  plugins: {
    LiveUpdate: {
      // Self-hosted: no Capawesome Cloud app id, no auto update. Our own code
      // asks our manifest endpoint and calls downloadBundle().
      autoUpdateStrategy: "none",
      readyTimeout: 10000,
      autoBlockRolledBackBundles: true,
      // PEM public key of the CI signing key (RSA, see the spike notes).
      publicKey: readFileSync(
        process.env.S6_PUBKEY ?? "/tmp/s6/pubkey.txt",
        "utf8",
      ).trim(),
    },
  },
};

export default config;
