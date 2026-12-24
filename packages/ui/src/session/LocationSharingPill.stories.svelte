<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { SHARING_STATES } from "./session.ts";
  import LocationSharingPill from "./LocationSharingPill.svelte";
  import SessionDemo from "./SessionDemo.svelte";
  import Stack from "../foundations/Stack.svelte";

  const { Story } = defineMeta({
    title: "Session/LocationSharingPill",
    component: LocationSharingPill,
    parameters: { status: "beta" },
  });
</script>

<!-- The pill as a button: a press opens the diagnostics. -->
<Story name="Default">
  {#snippet template()}
    <SessionDemo part="pill" />
  {/snippet}
</Story>

<!-- A stale fix, with its age. -->
<Story name="Stale">
  {#snippet template()}
    <SessionDemo part="pill" sharing="stale" />
  {/snippet}
</Story>

<!-- Every state, as plain labels. The visual baseline. -->
<Story name="All states">
  {#snippet template()}
    <Stack gap="200" align="start">
      {#each SHARING_STATES as state (state)}
        <LocationSharingPill {state} age={Temporal.Duration.from("PT4M")} />
      {/each}
    </Stack>
  {/snippet}
</Story>
