<!--
  An error boundary for the screens below it (controller). A screen that throws
  while it renders is reported, and replaced by the error frame with a retry,
  while the tab bar around it keeps working.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import type { Snippet } from "svelte";
  import { getAppContext } from "./context.ts";
  import { ref } from "./screens.ts";
  import ErrorFrame from "../views/ErrorFrame.svelte";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();

  const { app } = getAppContext();
</script>

<svelte:boundary onerror={(error) => app.reporter.report(error)}>
  {@render children()}
  {#snippet failed(_error, reset)}
    <ErrorFrame
      title={ref("error.web.screen.title")}
      body={ref("error.web.screen.body")}
      onRetry={reset}
      exitLabel={ref("common.action.goToGames")}
      onExit={() => void goto("/")}
    />
  {/snippet}
</svelte:boundary>
