<!--
  Takes part in going back (04 §3.5). Place it in a screen that can say no to
  a back request, such as a form with unsent changes. `onBack` returns
  `"handled"` to stop the back (and, for example, open a "discard changes?"
  dialog), or `"default"` to let it go on to the screen below it and
  finally the system.

  It listens from when it is mounted and is asked before the screens and
  handlers mounted earlier. That covers the Android back button and gesture,
  the iOS edge swipe and the browser's back button (`handleBack`). It draws
  nothing. An open dialog or sheet is closed first, before any handler.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import {
    type BackResult,
    refreshBackWanted,
    registerBackHandler,
  } from "./back.ts";

  interface Props {
    onBack: () => BackResult;
    enabled?: boolean;
    /**
     * Asked after every handler that is not a fallback, whichever mounted
     * first: for what back does when nothing inside the screen took it (a tab
     * bar going to its first tab).
     */
    fallback?: boolean;
  }

  const { onBack, enabled = true, fallback = false }: Props = $props();

  // Registered once, so its place in the order stays where it was mounted.
  // The props are read when a back request arrives.
  // A disabled handler does not make the shell send back requests.
  onMount(() =>
    registerBackHandler(
      () => (enabled ? onBack() : "default"),
      () => enabled,
      { fallback },
    )
  );
  $effect(() => {
    void enabled;
    refreshBackWanted();
  });
</script>
