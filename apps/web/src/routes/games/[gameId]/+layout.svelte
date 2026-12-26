<!--
  The game shell (03 §1.1): four in-game tabs around the screens of a started
  game. The shell is a controller component; it is made again for each game.
-->
<script lang="ts">
  import { page } from "$app/state";
  import type { Snippet } from "svelte";
  import GameShell from "#lib/GameShell.svelte";

  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();
</script>

{#key page.params["gameId"]}
  <GameShell gameId={page.params["gameId"] ?? ""}>
    {@render children()}
  </GameShell>
{/key}
