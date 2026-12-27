<!--
  Unlocks (controller): reads what the player has unlocked. The unlock itself
  is the flow at `/unlock` (SCR-02).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { Skeleton, Stack } from "@jetlag/ui";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import type { UnlockRow } from "../views/profile.ts";
  import UnlocksView from "../views/UnlocksView.svelte";
  import { getAppContext } from "./context.ts";
  import { loadUnlocks } from "./controllers/unlocks.ts";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  const { app } = getAppContext();
  const layout = getProfileLayout();

  let rows = $state.raw<readonly UnlockRow[] | undefined>(undefined);
  let failed = $state(false);

  async function load(): Promise<void> {
    failed = false;
    try {
      const unlocks = await loadUnlocks(app.http.api);
      rows = [
        { product: "base", unlocked: unlocks.base, path: "/unlock" },
        {
          product: "exp1",
          unlocked: unlocks.exp1,
          path: "/unlock/expansion",
        },
      ];
    } catch (error) {
      console.error(error);
      failed = true;
    }
  }

  onMount(() => void load());
</script>

<Screen id="profileUnlocks" bar={!layout.wide}>
  {#if rows !== undefined}
    <UnlocksView {rows} onOpen={(path) => void goto(path)} />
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
