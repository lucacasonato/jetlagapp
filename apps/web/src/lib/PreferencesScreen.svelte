<!--
  Preferences (controller): the appearance of this device and the units the
  account uses for map authoring (`PATCH /v1/me`).
-->
<script lang="ts">
  import { Skeleton, Stack } from "@jetlag/ui";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import PreferencesView from "../views/PreferencesView.svelte";
  import type { Appearance, UnitsChoice } from "../views/profile.ts";
  import { getAppContext } from "./context.ts";
  import type { Profile } from "./controllers/account.ts";
  import { failureMessage, failureOf } from "./controllers/failure.ts";
  import { catalog } from "./messages.ts";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  const { app } = getAppContext();
  const layout = getProfileLayout();

  let profile = $state.raw<Profile | undefined>(undefined);
  let failed = $state(false);
  // svelte-ignore state_referenced_locally
  let appearance = $state<Appearance>(app.appearance.value);
  let saving = $state(false);
  let error = $state.raw<ReturnType<typeof ref> | undefined>(undefined);
  let units = $state<UnitsChoice>("metric");

  async function load(): Promise<void> {
    failed = false;
    try {
      profile = await app.account.profile();
      units = profile.defaultUnits;
    } catch (cause) {
      console.error(cause);
      failed = true;
    }
  }

  function setAppearance(value: Appearance): void {
    app.appearance.set(value);
    appearance = value;
  }

  async function setUnits(value: UnitsChoice): Promise<void> {
    if (saving || value === units) return;
    const before = units;
    units = value;
    saving = true;
    error = undefined;
    try {
      await app.http.api.me.update({ defaultUnits: value });
      // The cached profile is out of date now.
      app.account.clear();
    } catch (cause) {
      units = before;
      error = failureMessage(failureOf(cause), (key) => catalog.has(key));
    } finally {
      saving = false;
    }
  }

  onMount(() => void load());
</script>

<Screen id="profilePreferences" bar={!layout.wide}>
  {#if profile !== undefined}
    <PreferencesView
      {appearance}
      {units}
      {saving}
      {error}
      onAppearance={setAppearance}
      onUnits={(value) => void setUnits(value)}
      onDismissError={() => (error = undefined)}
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
