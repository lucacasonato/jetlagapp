<!--
  Notifications (controller): the person's notification settings
  (`GET`/`PUT /v1/me/notifications`) and what the system says about
  notifications on this device. A change saves at once.
-->
<script lang="ts">
  import { Skeleton, Stack } from "@jetlag/ui";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import NotificationsView from "../views/NotificationsView.svelte";
  import type { NotificationPermission } from "../views/notifications.ts";
  import { getAppContext } from "./context.ts";
  import {
    NotificationSettingsModel,
    type SettingsState,
  } from "./controllers/notification-settings.ts";
  import { onForeground } from "./controllers/shell-notifications.ts";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  const { app } = getAppContext();
  const layout = getProfileLayout();

  const zone = Temporal.Now.timeZoneId();
  // svelte-ignore state_referenced_locally
  const model = new NotificationSettingsModel(app.http.api.me.notifications, () => zone);
  let current = $state.raw<SettingsState>(model.state);
  let permission = $state<NotificationPermission>("granted");
  let dismissed = $state(false);

  async function readPermission(): Promise<void> {
    try {
      const status = await app.primers.status("notifications");
      permission = status === "denied"
        ? "denied"
        : status === "notAsked"
        ? "notAsked"
        : "granted";
      // Turned on in the system settings: the server needs the token now.
      if (permission === "granted") void app.pushSync?.sync();
    } catch {
      // Without an answer there is nothing to warn about.
      permission = "granted";
    }
  }

  async function askPermission(): Promise<void> {
    await app.primers.ask("notifications");
    await readPermission();
  }

  onMount(() => {
    const stop = model.onChange(() => {
      current = model.state;
      if (model.state.kind === "ready" && model.state.saveFailed) {
        dismissed = false;
      }
    });
    void model.load();
    void readPermission();
    // Back from the system settings: what the system says may have changed.
    const stopForeground = onForeground({ window, document }, () => void readPermission());
    return () => {
      stop();
      stopForeground();
    };
  });
</script>

<Screen id="profileNotifications" bar={!layout.wide}>
  {#if current.kind === "ready"}
    <NotificationsView
      settings={current.settings}
      {permission}
      timeZone={zone}
      saveFailed={current.saveFailed && !dismissed}
      testing={current.testing}
      test={current.test}
      onMaster={(on) => void model.setMaster(on)}
      onCategory={(category, on) => void model.setCategory(category, on)}
      onQuiet={(change) => void model.setQuietHours(change)}
      onHideDetails={(on) => void model.setHideDetails(on)}
      onTest={() => void model.sendTest()}
      onPermission={() => void askPermission()}
      onDismissError={() => (dismissed = true)}
    />
  {:else if current.kind === "failed"}
    <ErrorFrame
      title={ref("profile.error.title")}
      body={ref("profile.error.body")}
      onRetry={() => void model.load()}
    />
  {:else}
    <Stack gap="300" padding="400">
      <Skeleton shape="card" label={ref("common.state.loading")} />
    </Stack>
  {/if}
</Screen>
