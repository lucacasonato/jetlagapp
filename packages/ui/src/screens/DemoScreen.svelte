<!--
  Demo screen view (V2-17, 04 §7.0). A screen is a view: it renders only from
  its view-model prop and reports actions through callback props. It never
  fetches data or touches the API, realtime, bridge or a store. A controller
  (a plain TS module) builds the view-model in the app; in the gallery a
  fixture view-model is passed straight in.
-->
<script lang="ts">
  import DemoPill from "../DemoPill.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import type { DemoScreenViewModel } from "./demo-screen.ts";

  interface Props {
    viewModel: DemoScreenViewModel;
    onAsk?: () => void;
  }

  const { viewModel, onAsk }: Props = $props();
</script>

<Stack gap="400">
  <Text msg={viewModel.pending} role="timerM" numeric />
  <DemoPill
    label={viewModel.askLabel}
    hint={viewModel.askHint}
    disabled={!viewModel.canAsk}
    onPress={onAsk}
  />
</Stack>
