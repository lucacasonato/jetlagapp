<script lang="ts">
  import { page } from "$app/state";
  import CurseScreen from "#lib/CurseScreen.svelte";
  import Screen from "#lib/Screen.svelte";
</script>

<Screen id="gameCurse">
  {#key page.params["curseId"]}
    <CurseScreen curseId={page.params["curseId"] ?? ""} />
  {/key}
</Screen>
