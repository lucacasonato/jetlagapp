<!--
  One screen of the stack (controller). Every route page renders this with its
  screen id: it draws the frame (`StackScreen`: title bar, back, swipe) and,
  until the SCR-* task for the screen lands, the placeholder body. It knows
  the route and the router; the views it draws know neither.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import {
    type BarAction,
    getMessagesContext,
    StackScreen,
    type TextContent,
  } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import { getAppContext } from "./context.ts";
  import {
    parentPath,
    ref,
    reportRoute,
    screenById,
  } from "./screens.ts";
  import ScreenFrame from "../views/ScreenFrame.svelte";

  interface Props {
    id: string;
    /** A title of the screen's own, such as the name of a room. */
    title?: TextContent | undefined;
    /** The body, once the screen has one. Without it, the placeholder shows. */
    children?: Snippet | undefined;
  }

  const { id, title: titleOverride, children }: Props = $props();

  const { app, back } = getAppContext();
  const messages = getMessagesContext();

  const screen = $derived(screenById(id));
  const parent = $derived(parentPath(screen, page.params));
  const root = $derived(screen.parent === undefined);
  const title = $derived(titleOverride ?? screen.title);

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

  // Reports and the page title name the screen the user is on.
  $effect(() => {
    app.setRoute(reportRoute(screen));
    return () => app.setRoute(undefined);
  });

  // Leaving the game shell never leaves the game (03 §1.1).
  const exit: BarAction = {
    id: "exit",
    icon: "nav.backArrow",
    label: ref("game.shell.exit"),
    onPress: () => void goto("/"),
  };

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
  onBack={parent === undefined ? undefined : () => back.pop(parent)}
  leading={screen.context === "game" && root ? exit : undefined}
  largeTitle={root && app.look !== "web"}
  animateEnter={!root}
>
  {#if children !== undefined}
    {@render children()}
  {:else}
    <ScreenFrame body={ref("common.placeholder.body")} {details} />
  {/if}
</StackScreen>
