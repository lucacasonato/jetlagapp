import type { CapacitorConfig } from "@capacitor/cli";

// The one Capacitor config for both shells. Native-side values that cannot
// import this file live in `apps/ios/App/Config/Base.xcconfig` and
// `apps/android/gradle.properties`; `src/config.test.ts` checks they agree.
const config: CapacitorConfig = {
  appId: "dev.lcas.jetlagapp",
  appName: "Jet Lag",
  // TODO(CLI-01): switch to the SvelteKit build (`../web/build`).
  webDir: "placeholder",
  ios: {
    path: "../ios",
  },
  experimental: {
    ios: {
      // `.iOS(.v18)` needs tools version 6.0 (the generated default is 5.9).
      spm: { swiftToolsVersion: "6.0" },
    },
  },
  android: {
    path: "../android",
  },
};

export default config;
