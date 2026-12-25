<!--
  The app context (03 §1.1): four tabs around the screens outside a game. Tab
  taps go to the router; the selected tab follows the route.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { AppShell, type NavItem, StackHost } from "@jetlag/ui";
  import type { Snippet } from "svelte";
  import Boundary from "#lib/Boundary.svelte";
  import { getAppContext } from "#lib/context.ts";
  import { APP_TABS, screenForRoute } from "#lib/screens.ts";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();

  const { app } = getAppContext();

  const nav: NavItem[] = APP_TABS.map((tab) => ({
    id: tab.id,
    icon: tab.icon,
    label: tab.title,
  }));

  const value = $derived(screenForRoute(page.route.id)?.tab);

  function open(id: string): void {
    const tab = APP_TABS.find((candidate) => candidate.id === id);
    if (tab !== undefined) void goto(tab.path);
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
  {value}
  variant="app"
  chrome={app.chrome}
  {content}
  onChange={open}
  onReselect={open}
/>
