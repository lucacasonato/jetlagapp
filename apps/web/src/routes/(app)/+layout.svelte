<!--
  The app context (03 §1.1): four tabs around the screens outside a game. Tab
  taps go to the router; the selected tab follows the route.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import {
    AppShell,
    BackHandler,
    getFullScreenOverlays,
    type NavItem,
    StackHost,
  } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import Boundary from "#lib/Boundary.svelte";
  import NativeTabs from "#lib/NativeTabs.svelte";
  import { getAppContext } from "#lib/context.ts";
  import { tabBack } from "#lib/controllers/tab-back.ts";
  import { APP_TABS, screenForRoute } from "#lib/screens.ts";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();

  const { app } = getAppContext();

  // A flow that takes the bottom bar's room (creating a room): no bar sits
  // below the stack, so its screens pad for the home indicator themselves.
  const fullScreen = getFullScreenOverlays();
  // svelte-ignore state_referenced_locally
  let reclaimed = $state(fullScreen?.reclaimsBar ?? false);
  $effect(() => {
    if (fullScreen === undefined) return;
    reclaimed = fullScreen.reclaimsBar;
    return fullScreen.onActiveChange(() => (reclaimed = fullScreen.reclaimsBar));
  });

  const nav: NavItem[] = APP_TABS.map((tab) => ({
    id: tab.id,
    icon: tab.icon,
    label: tab.title,
  }));

  // The native bar takes message keys of the native catalog.
  const nativeNav: NavItem[] = APP_TABS.map((tab) => ({
    id: tab.id,
    icon: tab.icon,
    label: tab.native,
  }));

  const value = $derived(screenForRoute(page.route.id)?.tab);

  function open(id: string): void {
    const tab = APP_TABS.find((candidate) => candidate.id === id);
    if (tab !== undefined) void goto(tab.path);
  }

  // Android back from Maps, Rules or Profile goes to Games, then leaves. Only
  // where the shell sends back requests: the browser's back button and the iOS
  // swipe go through the same chain, and walk the history instead.
  // svelte-ignore state_referenced_locally
  const androidBack = app.bridge.capabilities.has("nav.back.v1");
  const toFirst = tabBack(
    () => value,
    () => APP_TABS[0]?.id,
    () => void goto(APP_TABS[0]!.path, { replaceState: true }),
  );
</script>

{#snippet content()}
  <StackHost safeBottom={reclaimed}>
    <Boundary>
      {@render children()}
    </Boundary>
  </StackHost>
{/snippet}

<BackHandler fallback enabled={androidBack && toFirst.wants()} onBack={() => toFirst.back()} />
<NativeTabs
  items={nativeNav}
  {value}
  onSelect={open}
  onReselect={open}
/>
<AppShell
  {nav}
  {value}
  variant="app"
  chrome={app.chrome}
  {content}
  onChange={open}
  onReselect={open}
/>
