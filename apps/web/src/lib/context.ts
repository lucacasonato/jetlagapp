import { getContext, setContext } from "svelte";
import type { App } from "./controllers/app.ts";
import type { NativeStack } from "./controllers/native-stack.ts";
import type { RouterBack } from "./controllers/router-back.ts";

/** What the root layout shares with every screen. */
export interface AppContext {
  readonly app: App;
  readonly back: RouterBack;
  /** The iOS shell's native navigation stack, when it has one. */
  readonly nativeStack?: NativeStack | undefined;
}

const KEY = Symbol("jetlag.app");

export function setAppContext(value: AppContext): void {
  setContext(KEY, value);
}

export function getAppContext(): AppContext {
  const value = getContext<AppContext | undefined>(KEY);
  if (value === undefined) throw new Error("No app context.");
  return value;
}
