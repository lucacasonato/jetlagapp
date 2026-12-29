/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * `"1"` in the dev server and in a local or staging build, `"0"` in every
   * other build (`define` in `vite.config.ts`). The code of the test tools sits
   * behind a literal test of it, so a production bundle does not carry it.
   */
  readonly JETLAG_SIMULATED_LOCATION: "0" | "1" | undefined;
}
