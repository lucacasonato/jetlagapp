<!--
  The list of settings (controller): who is signed in, the pages, and sign
  out. It is the Profile tab on a phone and the list beside the page on a wide
  window, where `selected` marks the page that is open.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { Skeleton, Stack, userText } from "@jetlag/ui";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import ProfileHomeView from "../views/ProfileHomeView.svelte";
  import type { ProfileSection } from "../views/profile.ts";
  import { getAppContext } from "./context.ts";
  import type { Profile } from "./controllers/account.ts";
  import { signOutAndLeave } from "./controllers/sign-out.ts";
  import { readUnsent } from "./controllers/unsent.ts";
  import { ref } from "./screens.ts";

  interface Props {
    /** The page that is open beside the list. Absent: the list is the page. */
    selected?: ProfileSection | undefined;
  }

  const { selected }: Props = $props();

  const { app } = getAppContext();

  let profile = $state.raw<Profile | undefined>(undefined);
  let failed = $state(false);
  let base = $state<boolean | undefined>(undefined);
  let admin = $state(false);
  let unsent = $state(0);
  let confirming = $state(false);

  async function load(): Promise<void> {
    failed = false;
    try {
      profile = await app.account.profile();
    } catch (error) {
      console.error(error);
      failed = true;
      return;
    }
    // Without the admin state there is no admin row: the screen checks again.
    admin = await app.account.isAdmin().catch(() => false);
  }

  function known(): boolean | undefined {
    const state = app.unlocks.state();
    return state.kind === "known" ? state.unlocks.base : undefined;
  }

  onMount(() => {
    // The unlock state is a badge. Without it the row has no badge.
    base = known();
    const stop = app.unlocks.onChange(() => (base = known()));
    void app.unlocks.refresh();
    void load();
    return stop;
  });

  // The offline store is not opened for this: the count is read from the
  // device's own, and only when Sign out is pressed.
  async function askSignOut(): Promise<void> {
    unsent = await readUnsent(app.durable);
    confirming = true;
  }

  // A full load, not a route change: the clients, the offline store and the
  // sockets of the account that left must not stay in memory for the next one.
  const leave = (path: string) => location.assign(path);
</script>

{#if profile !== undefined}
  <ProfileHomeView
    name={profile.displayName === null ? undefined : userText(profile.displayName)}
    email={profile.email === null ? undefined : userText(profile.email)}
    baseUnlocked={base}
    {admin}
    {selected}
    onOpen={(path) => void goto(path)}
    {unsent}
    bind:confirming
    onAskSignOut={() => void askSignOut()}
    onSignOut={() => void signOutAndLeave(app, leave)}
  />
{:else if failed}
  <ErrorFrame
    title={ref("profile.error.title")}
    body={ref("profile.error.body")}
    onRetry={() => void load()}
  />
{:else}
  <Stack gap="300" padding="400">
    <Skeleton shape="card" label={ref("common.state.loading")} />
  </Stack>
{/if}
