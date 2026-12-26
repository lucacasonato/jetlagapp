<!--
  The Profile tab (controller): reads the profile and what is unlocked, and
  signs the person out. After sign-out the next screen is Welcome.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { Skeleton, Stack, userText } from "@jetlag/ui";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import ProfileHomeView from "../views/ProfileHomeView.svelte";
  import { getAppContext } from "./context.ts";
  import type { Profile } from "./controllers/account.ts";
  import { loadUnlocks } from "./controllers/unlocks.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";
  import { signOutAndLeave } from "./controllers/sign-out.ts";

  const { app } = getAppContext();

  let profile = $state.raw<Profile | undefined>(undefined);
  let failed = $state(false);
  let base = $state<boolean | undefined>(undefined);

  async function load(): Promise<void> {
    failed = false;
    try {
      profile = await app.account.profile();
    } catch (error) {
      console.error(error);
      failed = true;
      return;
    }
    // The unlock state is a badge. Without it the row has no badge.
    base = await loadUnlocks(app.http.api).then((unlocks) => unlocks.base)
      .catch(() => undefined);
  }

  onMount(() => void load());

  // A full load, not a route change: the clients, the offline store and the
  // sockets of the account that left must not stay in memory for the next one.
  const leave = (path: string) => location.assign(path);
</script>

<Screen id="profile">
  {#if profile !== undefined}
    <ProfileHomeView
      name={profile.displayName === null
        ? undefined
        : userText(profile.displayName)}
      email={profile.email === null ? undefined : userText(profile.email)}
      baseUnlocked={base}
      onOpen={(path) => void goto(path)}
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
</Screen>
