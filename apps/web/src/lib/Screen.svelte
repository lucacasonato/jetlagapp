<!--
  One screen of the stack (controller). Every route page renders this with its
  screen id: it draws the frame (`StackScreen`: title bar, back, swipe) and,
  until the SCR-* task for the screen lands, the placeholder body. It knows
  the route and the router; the views it draws know neither.
-->
<script lang="ts">
  import { page } from "$app/state";
  import {
    getMessagesContext,
    StackScreen,
    type BarAction,
    type TextContent,
  } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { getAppContext } from "./context.ts";
  import { routeOf } from "./controllers/native-stack.ts";
  import {
    parentPath,
    ref,
    reportRoute,
    screenById,
  } from "./screens.ts";
  import ScreenFrame from "../views/ScreenFrame.svelte";
  import { setOnboardingHeader, WIDE_QUERY } from "../views/onboarding-frame.ts";

  interface Props {
    id: string;
    /** A title of the screen's own, such as the name of a room. */
    title?: TextContent | undefined;
    /** The body, once the screen has one. Without it, the placeholder shows. */
    children?: Snippet | undefined;
    /** `false`: no top bar, for a screen whose own heading is the title. */
    bar?: boolean;
    /** Actions at the end of the top bar. */
    trailing?: readonly BarAction[] | undefined;
    /**
     * `false`: a plain title on iOS even for a root screen. For a screen
     * whose body does not scroll (a feed), where a large title never collapses.
     */
    large?: boolean;
    /**
     * A sign-in screen (`OnboardingFrame`). On the web look and on wide
     * windows it has no top bar: the frame shows the title and the way back.
     */
    onboarding?: boolean;
    /** Runs on under a floating tab bar (iOS), as a map does (`StackScreen`). */
    underBar?: boolean;
  }

  const {
    id,
    title: titleOverride,
    children,
    bar: wantsBar = true,
    large = true,
    trailing,
    onboarding = false,
    underBar = false,
  }: Props = $props();

  const { app, back, nativeStack } = getAppContext();
  const messages = getMessagesContext();

  const screen = $derived(screenById(id));
  const parent = $derived(parentPath(screen, page.params, page.url.searchParams));
  const root = $derived(screen.parent === undefined);
  // A game's tabs have no title bar: the role banner above them and the tab
  // bar say where you are, and nothing may sit over the banner.
  const bar = $derived(wantsBar && !(root && screen.context === "game"));
  const title = $derived(titleOverride ?? screen.title);

  const wide = new MediaQuery(WIDE_QUERY, false);
  const ownHeader = $derived(onboarding && (app.look === "web" || wide.current));
  const onBack = $derived(
    parent === undefined ? undefined : () => back.pop(parent),
  );
  setOnboardingHeader({
    get own() {
      return ownHeader && bar;
    },
    get bar() {
      return bar && !ownHeader;
    },
    get title() {
      return title;
    },
    get onBack() {
      return onBack;
    },
  });

  const details = $derived([
    ...Object.entries(page.params).flatMap(([name, value]) =>
      value === undefined || value === ""
        ? []
        : [ref("common.placeholder.param", { name, value })]
    ),
    ...[...page.url.searchParams].map(([name, value]) =>
      ref("common.placeholder.param", { name, value })
    ),
  ]);

  const largeTitle = $derived(large && root && app.look !== "web");

  // The native stack's bar: the title and the actions. A large title stays
  // in the page, so the native bar is hidden then.
  $effect(() => {
    nativeStack?.setScreen(
      {
        route: routeOf(page.url),
        title: messages.resolve(title),
        barHidden: !bar || ownHeader || largeTitle,
        trailing: (trailing ?? []).map((action) => ({
          id: action.id,
          icon: action.icon,
          label: messages.resolve(action.label),
          onPress: action.onPress,
        })),
      },
      (key) => messages.resolve(key),
    );
  });

  // Reports and the page title name the screen the user is on.
  $effect(() => {
    app.setRoute(reportRoute(screen));
    return () => app.setRoute(undefined);
  });

  const pageTitle = $derived(
    messages.resolve(
      ref("common.title.page", {
        title: messages.resolve(title),
        app: messages.resolve(ref("common.app.name")),
      }),
    ),
  );
</script>

<svelte:head>
  <title>{pageTitle}</title>
</svelte:head>

<StackScreen
  id={screen.id}
  {title}
  {onBack}
  {...trailing === undefined ? {} : { trailing }}
  ghostBelow={parent !== undefined}
  {largeTitle}
  animateEnter={!root}
  bar={bar && !ownHeader}
  {underBar}
>
  {#if children !== undefined}
    {@render children()}
  {:else}
    <ScreenFrame body={ref("common.placeholder.body")} {details} />
  {/if}
</StackScreen>
