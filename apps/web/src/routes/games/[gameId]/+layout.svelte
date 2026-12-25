<!--
  The game shell (03 §1.1): four in-game tabs. The third one is Hand, Questions
  or Next run, by role and phase. Leaving the shell never leaves the game.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { AppShell, type NavItem, StackHost } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import Boundary from "#lib/Boundary.svelte";
  import { getAppContext } from "#lib/context.ts";
  import {
    fill,
    gameTabs,
    ref,
    screenForRoute,
    type ThirdTab,
    thirdTabOf,
  } from "#lib/screens.ts";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();

  const { app } = getAppContext();

  const screen = $derived(screenForRoute(page.route.id));

  // TODO(SCR-07a): the third tab follows the viewer's role and the run phase.
  // Without a loaded game it is the one the route names, else Questions.
  let remembered = $state<ThirdTab>("questions");
  const named = $derived(thirdTabOf(screen));
  $effect(() => {
    if (named !== undefined) remembered = named;
  });
  const tabs = $derived(gameTabs(named ?? remembered));
  const nav = $derived<NavItem[]>(
    tabs.map((tab) => ({ id: tab.id, icon: tab.icon, label: tab.title })),
  );

  function open(id: string): void {
    const tab = tabs.find((candidate) => candidate.id === id);
    if (tab !== undefined) void goto(fill(tab.path, page.params));
  }
</script>

{#snippet content()}
  <StackHost>
    <Boundary>
      {@render children()}
    </Boundary>
  </StackHost>
{/snippet}

<AppShell
  {nav}
  value={screen?.tab}
  variant="game"
  chrome={app.chrome}
  navLabel={ref("a11y.nav.game")}
  {content}
  onChange={open}
  onReselect={open}
/>
