// Which environment a build is for. It is data (`JETLAG_APP_ENV` at build time,
// `appEnv` in `config.json`) and has no imports, so the page can use it too.
// Production is what nothing says, so a build or a config that forgot to name
// its environment is the safe one.

export const APP_ENVS = ["local", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

/** `JETLAG_APP_ENV` as an environment. Unset is production. */
export function appEnvOf(value: string | undefined): AppEnv {
  if (value === undefined || value === "") return "production";
  const found = APP_ENVS.find((env) => env === value);
  if (found === undefined) {
    throw new Error(
      `JETLAG_APP_ENV: "${value}" is not one of ${APP_ENVS.join(", ")}`,
    );
  }
  return found;
}

/**
 * Whether test-only tools may be in a build, or on in a page, of this
 * environment: local and staging, never production. Anything that is not named
 * (no `appEnv` in an old `config.json`) is production.
 */
export function allowsTestTools(appEnv: AppEnv | undefined): boolean {
  return appEnv === "local" || appEnv === "staging";
}

/**
 * The key the simulated location keeps its position under. It is also the
 * string `finish-build.ts` looks for in a production bundle: the build fails
 * if it finds it, because it means the simulator was not left out.
 */
export const SIMULATED_LOCATION_MARK = "jetlag.simulatedLocation";

/**
 * Strings that only the test tools' code carries. A build for production must
 * have none of them: `finish-build.ts` reads every script of the build.
 */
export const TEST_TOOL_MARKS = [
  SIMULATED_LOCATION_MARK,
  "data-location-simulator",
  "data-skip-hiding",
] as const;

/** Which of the marks `text` holds. */
export function testToolMarksIn(text: string): string[] {
  return TEST_TOOL_MARKS.filter((mark) => text.includes(mark));
}
