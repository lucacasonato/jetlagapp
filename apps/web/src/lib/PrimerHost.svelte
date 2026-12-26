<!--
  Where permission primers appear (controller). A screen asks with
  `app.primers.ask(kind)`; this shows the sheet while the primer is open and
  passes the buttons back to the primers.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { ref } from "./screens.ts";
  import PrimerSheet from "../views/PrimerSheet.svelte";

  const { app } = getAppContext();
  const primers = app.primers;

  // svelte-ignore state_referenced_locally
  let open = $state(primers.open);

  onMount(() => primers.onChange(() => (open = primers.open)));

  /** The sheet's title is what the primer is about. */
  const TITLES = {
    locationWhileUsing: ref("primer.location.title"),
    locationRun: ref("primer.run.title"),
    notifications: ref("primer.notifications.title"),
    camera: ref("primer.camera.title"),
    motion: ref("primer.motion.title"),
    pwaInstall: ref("primer.install.title"),
  } as const;
</script>

{#if open !== undefined}
  <PrimerSheet
    kind={open.kind}
    platform={primers.platform}
    state={open.state}
    title={TITLES[open.kind]}
    onContinue={() => void primers.continue()}
    onOpenSettings={primers.canOpenSettings
      ? () => void primers.openSettings()
      : undefined}
    onSkip={() => primers.skip()}
  />
{/if}
