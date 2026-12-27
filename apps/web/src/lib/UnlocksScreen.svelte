<!--
  Unlocks (controller): what the player has unlocked, from the device's kept
  copy at once and from the api when it can be reached. The unlock itself is
  the flow at `/unlock` (SCR-02).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { Skeleton, Stack } from "@jetlag/ui";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import type { UnlockRow } from "../views/profile.ts";
  import UnlocksView from "../views/UnlocksView.svelte";
  import { getAppContext } from "./context.ts";
  import type { UnlockState } from "./controllers/unlocks.ts";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  const { app } = getAppContext();
  const layout = getProfileLayout();

  // svelte-ignore state_referenced_locally
  let granted = $state.raw<UnlockState>(app.unlocks.state());

  const rows = $derived<readonly UnlockRow[] | undefined>(
    granted.kind === "known"
      ? [
        { product: "base", unlocked: granted.unlocks.base, path: "/unlock" },
        {
          product: "exp1",
          unlocked: granted.unlocks.exp1,
          path: "/unlock/expansion",
        },
      ]
      : undefined,
  );

  function load(): void {
    granted = app.unlocks.state();
    void app.unlocks.refresh();
  }

  onMount(() => {
    const stop = app.unlocks.onChange(() => (granted = app.unlocks.state()));
    void app.unlocks.refresh();
    return stop;
  });
</script>

<Screen id="profileUnlocks" bar={!layout.wide}>
  {#if rows !== undefined}
    <UnlocksView {rows} onOpen={(path) => void goto(path)} />
  {:else if granted.kind === "unavailable"}
    <div data-testid="unlocks-offline">
      <ErrorFrame
        title={ref("profile.unlocks.offlineTitle")}
        body={ref("profile.unlocks.offlineBody")}
        onRetry={load}
      />
    </div>
  {:else}
    <Stack gap="300" padding="400">
      <Skeleton shape="card" label={ref("common.state.loading")} />
    </Stack>
  {/if}
</Screen>
