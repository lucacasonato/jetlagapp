<!--
  The error page of a route (controller): a missing route says so, any other
  failure says the screen failed, with a retry and a way back to Games. The
  texts are catalog messages (03 §1.4).
-->
<script lang="ts">
  import { goto, invalidateAll } from "$app/navigation";
  import { page } from "$app/state";
  import { ref } from "./screens.ts";
  import ErrorFrame from "../views/ErrorFrame.svelte";

  const missing = $derived(page.status === 404);
</script>

<ErrorFrame
  title={ref(missing ? "error.web.notFound.title" : "error.web.screen.title")}
  body={ref(missing ? "error.web.notFound.body" : "error.web.screen.body")}
  onRetry={missing ? undefined : () => void invalidateAll()}
  exitLabel={ref("common.action.goToGames")}
  onExit={() => void goto("/")}
/>
