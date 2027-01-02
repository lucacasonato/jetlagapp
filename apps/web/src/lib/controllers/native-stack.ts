// The router driving the iOS shell's native navigation stack (05 §1.4).
//
// A push: `beforeNavigate` asks the shell to cover the screen with a still,
// the router renders the new route under it, and `afterNavigate` sends
// `push`, which slides a new native screen in with the web view. Focus calls
// are held meanwhile (`FocusGate`): a field the new screen focuses gets the
// keyboard once the web view is on that screen, not over the one leaving.
//
// A pop the shell did (back button, swipe) arrives as `didPop`: the router
// goes back in history without an animation of its own, then the shell takes
// the still away. A root screen (each tab's first screen, in the app and in
// a game) resets the stack, so a tab switch leaves no screens of the tab
// before it.
//
// A deep link opens with the parents of its screen below it (screens.ts).
// Each is rendered once, behind a still of the screen on top, so that a
// swipe back shows it rather than a blank screen.
import type {
  JetlagBridge,
  NavStackBarItem,
  NavStackEntry,
} from "@jetlag/bridge";
import type { MsgRef } from "@jetlag/i18n";
import type { BackResult } from "@jetlag/ui";
import { type Screen, screenForRoute, SCREENS } from "../screens.ts";
import type { FocusGate } from "./focus-gate.ts";

/** A button of the native bar. */
export interface BarItem {
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  readonly onPress: () => void;
}

/** What the screen on top tells the shell's bar. */
export interface ScreenMeta {
  /**
   * The route this screen draws (`routeOf`). The bar it asks for belongs to
   * that route alone: a screen that is not drawn yet, or never is (the game
   * shell shows a spinner before its first screen), must not borrow the bar of
   * the screen that was on top before it.
   */
  readonly route: string;
  readonly title: string;
  /** The screen draws its own bar (a large title), or none. */
  readonly barHidden: boolean;
  readonly trailing: readonly BarItem[];
}

export interface NativeStackDeps {
  readonly bridge: JetlagBridge;
  readonly focus: FocusGate;
  /** `goto(path, { replaceState: true })`. */
  replace(path: string): Promise<void>;
  /** `history.go(delta)`. */
  go(delta: number): void;
  /** Tells the back chain the next popstate is the shell's own. */
  skipNextBack(): void;
  /** Resolves once the page has painted what the router rendered. */
  painted(): Promise<void>;
  /** The SvelteKit history index of the current entry. */
  historyIndex(): number | undefined;
  /** The back chain (`handleBack` of `@jetlag/ui`). */
  handleBack(): BackResult;
  /** Whether the page would take back itself (`subscribeBackWanted`). */
  subscribeBackWanted(listener: (wanted: boolean) => void): () => void;
}

interface NavigationTarget {
  readonly url: URL;
  readonly route: { readonly id: string | null };
}

interface Navigation {
  readonly type: string | null;
  readonly from: NavigationTarget | null;
  readonly to: NavigationTarget | null;
  readonly complete?: Promise<void>;
}

interface Entry {
  readonly entry: NavStackEntry;
  /** Going back in history from this entry reaches the one below. */
  readonly backable: boolean;
}

/** The route of a URL as the native stack names it. */
export function routeOf(
  url: { readonly pathname: string; readonly search: string },
): string {
  return url.pathname + url.search;
}

export class NativeStack {
  readonly #deps: NativeStackDeps;
  #meta: ScreenMeta | undefined;
  #resolve: ((ref: MsgRef) => string) | undefined;
  #actions = new Map<string, () => void>();
  #stack: Entry[] = [];
  /** A covered navigation: the history index it started from. */
  #pending: { index: number | undefined; cover: Promise<void> } | undefined;
  /** The shell popped and the router is following. */
  #following = false;
  /** The stack below a deep link is being built. */
  #building = false;
  readonly #stops: (() => void)[] = [];

  constructor(deps: NativeStackDeps) {
    this.#deps = deps;
    const navstack = deps.bridge.navstack;
    const handles = [
      navstack.addListener("didPop", ({ count }) => void this.#didPop(count)),
      navstack.addListener("backRequested", () => void deps.handleBack()),
      navstack.addListener("barItem", ({ id }) => this.#actions.get(id)?.()),
    ];
    this.#stops.push(() => handles.forEach((h) => h.remove()));
    this.#stops.push(
      deps.subscribeBackWanted((wanted) => navstack.setBackGuarded(wanted)),
    );
  }

  dispose(): void {
    for (const stop of this.#stops.splice(0)) stop();
  }

  /** The screen on top says what its bar shows. */
  setScreen(meta: ScreenMeta, resolve: (ref: MsgRef) => string): void {
    this.#meta = meta;
    this.#resolve = resolve;
    this.#actions = new Map(
      meta.trailing.map((item) => [item.id, item.onPress]),
    );
    if (this.#pending !== undefined || this.#following || this.#building) {
      return;
    }
    // Only the screen on top is told: a screen that mounts while the router
    // is still on its way to it is picked up when the shell enters it.
    const top = this.#stack.at(-1);
    if (top === undefined || !sameRoute(top.entry.route, meta.route)) return;
    const entry = this.#entry(top.entry.route);
    this.#stack[this.#stack.length - 1] = { ...top, entry };
    this.#deps.bridge.navstack.update(entry);
  }

  beforeNavigate(navigation: Navigation): void {
    if (navigation.type !== "link" && navigation.type !== "goto") return;
    if (navigation.from === null || this.#following || this.#building) return;
    this.#deps.focus.close();
    const pending = {
      index: this.#deps.historyIndex(),
      cover: this.#deps.bridge.navstack.cover().catch(() => {}),
    };
    this.#pending = pending;
    navigation.complete?.catch(() => {
      if (this.#pending !== pending) return;
      this.#pending = undefined;
      this.#deps.bridge.navstack.uncover();
      this.#deps.focus.open();
    });
  }

  async afterNavigate(navigation: Navigation): Promise<void> {
    const to = navigation.to;
    if (to === null || this.#building) return;
    const route = routeOf(to.url);
    if (navigation.type === "enter") {
      await this.#enter(route);
      return;
    }
    if (this.#following) {
      this.#following = false;
      await this.#deps.painted();
      const top = this.#stack.at(-1);
      if (top !== undefined) {
        const entry = this.#entry(top.entry.route);
        this.#stack[this.#stack.length - 1] = { ...top, entry };
        this.#deps.bridge.navstack.update(entry);
      }
      this.#deps.bridge.navstack.uncover();
      this.#deps.focus.open();
      return;
    }
    const pending = this.#pending;
    if (pending === undefined) return;
    this.#pending = undefined;
    const pushed = (this.#deps.historyIndex() ?? 0) > (pending.index ?? 0);
    await pending.cover;
    await this.#deps.painted();
    const screen = screenForRoute(to.route.id);
    const entry = this.#entry(route);
    try {
      if (screen?.parent === undefined) {
        this.#stack = [{ entry, backable: false }];
        await this.#deps.bridge.navstack.reset([entry]);
      } else if (pushed) {
        this.#stack.push({ entry, backable: true });
        await this.#deps.bridge.navstack.push(entry);
      } else {
        const top = this.#stack.at(-1);
        this.#stack[Math.max(0, this.#stack.length - 1)] = {
          entry,
          backable: top?.backable ?? false,
        };
        await this.#deps.bridge.navstack.replace(entry);
      }
    } finally {
      this.#deps.focus.open();
    }
  }

  /** An in-page back: the shell pops with its own animation. */
  pop(): boolean {
    if (this.#stack.length < 2) return false;
    void this.#deps.bridge.navstack.pop(1);
    return true;
  }

  async #didPop(count: number): Promise<void> {
    const popped = this.#stack.splice(-count, count);
    const target = this.#stack.at(-1);
    if (target === undefined) return;
    this.#following = true;
    this.#deps.focus.close();
    if (popped.length === count && popped.every((e) => e.backable)) {
      this.#deps.skipNextBack();
      this.#deps.go(-count);
    } else {
      await this.#deps.replace(target.entry.route);
    }
  }

  async #enter(route: string): Promise<void> {
    const navstack = this.#deps.bridge.navstack;
    this.#deps.focus.close();
    try {
      await this.#deps.painted();
      const chain = this.#chain(route);
      this.#stack = chain.map((r, i) => ({
        entry: i === chain.length - 1 ? this.#entry(r) : this.#placeholder(r),
        backable: false,
      }));
      await navstack.reset(this.#stack.map((e) => e.entry));
      if (chain.length < 2) return;
      // Each screen below is drawn once, with the bar it will have, while
      // the whole stack is frozen behind a still, so that a swipe back has
      // something to show.
      this.#building = true;
      const top = this.#stack.at(-1)!;
      await navstack.freeze();
      for (let i = 0; i < chain.length - 1; i += 1) {
        await this.#deps.replace(chain[i]!);
        await this.#deps.painted();
        const entry = this.#entry(chain[i]!);
        this.#stack[i] = { ...this.#stack[i]!, entry };
        navstack.update(entry);
        await this.#deps.painted();
        await navstack.capture(i);
      }
      await this.#deps.replace(top.entry.route);
      await this.#deps.painted();
      this.#stack[this.#stack.length - 1] = {
        ...top,
        entry: this.#entry(top.entry.route),
      };
      // Same routes in the same places: the stills stay, the titles update.
      await navstack.reset(this.#stack.map((e) => e.entry));
      await this.#deps.painted();
    } finally {
      if (this.#building) navstack.thaw();
      this.#building = false;
      this.#deps.focus.open();
    }
  }

  /**
   * What the bar of `route` shows. Its own screen says so once it is drawn;
   * until then (and for a route with no screen of its own yet) the screen
   * table does, never the screen that was drawn before it: the bar of a lobby
   * must not stay over the game that follows it.
   */
  #entry(route: string): NavStackEntry {
    const meta = this.#meta !== undefined && sameRoute(this.#meta.route, route)
      ? this.#meta
      : undefined;
    if (meta === undefined) return this.#placeholder(route);
    return {
      route,
      title: meta.title,
      barHidden: meta.barHidden,
      trailing: meta.trailing.map((item): NavStackBarItem => ({
        id: item.id,
        icon: item.icon,
        label: item.label,
      })),
    };
  }

  /** A screen that has not been drawn yet: a screen below a deep link, or one still loading. */
  #placeholder(route: string): NavStackEntry {
    const screen = matchScreen(pathOf(route))?.screen;
    return {
      route,
      title: screen === undefined || this.#resolve === undefined
        ? ""
        : this.#resolve(screen.title),
      barHidden: screen?.parent === undefined,
      trailing: [],
    };
  }

  /** The route and the parents above it, from the screen table. */
  #chain(route: string): string[] {
    const chain = [route];
    let path = pathOf(route);
    for (let i = 0; i < 8; i += 1) {
      const match = matchScreen(path);
      if (match === undefined || match.screen.parent === undefined) break;
      path = fillParent(match.screen.parent, match.params);
      chain.unshift(path);
    }
    return chain;
  }
}

/** Two routes name the same place, however each was spelled (escapes). */
function sameRoute(a: string, b: string): boolean {
  if (a === b) return true;
  const base = "http://route.invalid";
  const left = new URL(a, base);
  const right = new URL(b, base);
  return left.pathname === right.pathname && left.search === right.search;
}

function pathOf(route: string): string {
  return new URL(route, "http://route.invalid").pathname;
}

function patternOf(screen: Screen): RegExp {
  const body = screen.path.replace(
    /\/:([A-Za-z]+)(\?)?/g,
    (_, name: string, optional: string | undefined) =>
      optional === undefined ? `/(?<${name}>[^/]+)` : `(?:/(?<${name}>[^/]+))?`,
  );
  return new RegExp(`^${body}/?$`);
}

/** The screen whose path matches, with its parameters. */
export function matchScreen(
  path: string,
): { screen: Screen; params: Record<string, string> } | undefined {
  for (const screen of SCREENS) {
    const found = patternOf(screen).exec(path);
    if (found !== null) {
      const params: Record<string, string> = {};
      for (const [k, v] of Object.entries(found.groups ?? {})) {
        if (v !== undefined) params[k] = decodeURIComponent(v);
      }
      return { screen, params };
    }
  }
  return undefined;
}

function fillParent(parent: string, params: Record<string, string>): string {
  return parent.replace(
    /\/:([A-Za-z]+)(\?)?/g,
    (_, name: string) =>
      params[name] === undefined ? "" : `/${encodeURIComponent(params[name])}`,
  );
}
