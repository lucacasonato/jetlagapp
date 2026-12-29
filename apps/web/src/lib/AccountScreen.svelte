<!--
  Account (controller): saves the display name, lists the devices and signs
  a device out. The name follows the same checks as the profile step.
-->
<script lang="ts">
  import { Skeleton, Stack, userText } from "@jetlag/ui";
  import { onMount } from "svelte";
  import AccountView from "../views/AccountView.svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import type { DeviceRow } from "../views/profile.ts";
  import { getAppContext } from "./context.ts";
  import { checkName, NAME_MAX, type Profile } from "./controllers/account.ts";
  import { failureMessage, failureOf } from "./controllers/failure.ts";
  import { deviceRows, hereOf, nameProblem } from "./controllers/profile.ts";
  import { signOutAndLeave } from "./controllers/sign-out.ts";
  import { readUnsent } from "./controllers/unsent.ts";
  import { catalog } from "./messages.ts";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  const { app } = getAppContext();
  const layout = getProfileLayout();

  let profile = $state.raw<Profile | undefined>(undefined);
  let failed = $state(false);
  let name = $state("");
  let saving = $state(false);
  let saved = $state(false);
  let savedTimer: ReturnType<typeof setTimeout> | undefined;
  let nameError = $state.raw<ReturnType<typeof ref> | undefined>(undefined);
  let devices = $state.raw<readonly DeviceRow[] | "loading" | "failed">(
    "loading",
  );

  async function load(): Promise<void> {
    failed = false;
    try {
      profile = await app.account.profile();
      name = profile.displayName ?? "";
    } catch (error) {
      console.error(error);
      failed = true;
      return;
    }
    await loadDevices();
  }

  async function loadDevices(): Promise<void> {
    try {
      const page = await app.http.api.me.devices.list({ limit: 50 });
      devices = deviceRows(
        page.items,
        app.http.serverClock.now(),
        hereOf(navigator.userAgent),
      );
    } catch (error) {
      console.error(error);
      devices = "failed";
    }
  }

  async function save(text: string): Promise<void> {
    if (saving) return;
    const check = checkName(text);
    if (check !== "ok") {
      nameError = nameProblem(check, NAME_MAX);
      return;
    }
    saving = true;
    saved = false;
    nameError = undefined;
    try {
      profile = await app.account.saveName(text);
      name = profile.displayName ?? text.trim();
      saved = true;
      // The check is a confirmation, not a state: it goes after a moment.
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => (saved = false), 2000);
    } catch (cause) {
      nameError = failureMessage(failureOf(cause), (key) => catalog.has(key));
    } finally {
      saving = false;
    }
  }

  async function revoke(deviceId: string): Promise<void> {
    try {
      await app.http.api.me.devices.revoke({ deviceId });
    } catch (error) {
      console.error(error);
    }
    await loadDevices();
  }

  let unsent = $state(0);
  let confirming = $state(false);

  // The offline store is not opened for this: the count is read from the
  // device's own, and only when Sign out is pressed.
  async function askSignOut(): Promise<void> {
    unsent = await readUnsent(app.durable);
    confirming = true;
  }

  onMount(() => {
    void load();
    return () => clearTimeout(savedTimer);
  });
</script>

<Screen id="profileAccount" bar={!layout.wide}>
  {#if profile !== undefined}
    <AccountView
      bind:name
      email={profile.email === null ? undefined : userText(profile.email)}
      {saving}
      {saved}
      dirty={name.trim() !== (profile.displayName ?? "")}
      {nameError}
      {devices}
      onSave={(text) => void save(text)}
      onRevert={() => {
        name = profile?.displayName ?? "";
        nameError = undefined;
      }}
      onInput={() => {
        nameError = undefined;
        saved = false;
      }}
      {unsent}
      bind:confirming
      onAskSignOut={() => void askSignOut()}
      onSignOut={() =>
        void signOutAndLeave(app, (path) => location.assign(path))}
      onRevoke={(id) => void revoke(id)}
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
