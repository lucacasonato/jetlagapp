<script lang="ts">
  import MapTab from "#lib/MapTab.svelte";
  import Screen from "#lib/Screen.svelte";
</script>

<!-- A map needs the height: no title bar, as in a maps app. The role banner
     above names the game. On iOS it runs on under the floating tab bar. -->
<Screen id="gameMap" bar={false} underBar>
  <MapTab />
</Screen>
