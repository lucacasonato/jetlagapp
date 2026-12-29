<!--
  The seekers' blocking curse (03 §5.10, G15): its card and what clears it in a
  large sheet that cannot be dismissed. It is lowered by its grabber to look at
  the map or the feed underneath, and on a wide window it is the side panel. A
  view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { Sheet } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { CurseActions, CurseDetail } from "./curses.ts";
  import CurseDetailView from "./CurseDetailView.svelte";

  interface Props {
    open: boolean;
    detail: CurseDetail;
    actions: CurseActions;
  }

  const { open, detail, actions }: Props = $props();
</script>

<Sheet
  {open}
  title={ref("game.curse.blocking.title")}
  size="large"
  blocking
  dismissible={false}
>
  <div data-testid="curse-sheet">
    <CurseDetailView {detail} {actions} />
  </div>
</Sheet>
