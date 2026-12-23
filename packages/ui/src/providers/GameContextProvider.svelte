<!--
  Game-scoped settings for the components below (04 §5.1): unit system,
  time zone, size, expansion, pinned map version and the viewer's role. It
  has no markup. It sits inside the ThemeProvider and outside the
  UiMessagesProvider, so messages are resolved with the game's units and
  time zone.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { type GameContext, setGameContext } from "../context/game.ts";

  interface Props extends GameContext {
    children: Snippet;
  }

  const {
    units,
    timeZone,
    size,
    expansion,
    mapVersion,
    viewerRole,
    children,
  }: Props = $props();

  setGameContext({
    get units() {
      return units;
    },
    get timeZone() {
      return timeZone;
    },
    get size() {
      return size;
    },
    get expansion() {
      return expansion;
    },
    get mapVersion() {
      return mapVersion;
    },
    get viewerRole() {
      return viewerRole;
    },
  });
</script>

{@render children()}
