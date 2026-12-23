<!--
  Demo screen view (V2-17, 04 §7.0). A screen is a view: it renders only from
  its view-model prop and reports actions through callback props. It never
  fetches data or touches the API, realtime, bridge or a store. A controller
  (a plain TS module) builds the view-model in the app; in the gallery a
  fixture view-model is passed straight in.
-->
<script lang="ts">
  import DemoPill from "../DemoPill.svelte";
  import type { DemoScreenViewModel } from "./demo-screen.ts";

  interface Props {
    viewModel: DemoScreenViewModel;
    onAsk?: () => void;
  }

  const { viewModel, onAsk }: Props = $props();
</script>

<section class="screen">
  <p class="count">{viewModel.pendingQuestions}</p>
  <DemoPill disabled={!viewModel.canAsk} onPress={onAsk} />
</section>

<style>
  .screen {
    display: grid;
    gap: var(--wp-space-400);
  }

  .count {
    margin: 0;
    font-family: var(--wp-font-display);
    font-size: var(--wp-type-body-size);
    font-variant-numeric: var(--wp-font-numeric-tabular);
  }
</style>
