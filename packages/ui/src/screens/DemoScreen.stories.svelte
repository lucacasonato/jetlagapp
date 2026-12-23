<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fn } from "storybook/test";
  import DemoScreen from "./DemoScreen.svelte";
  import { demoScreenFixtures } from "./demo-screen.ts";

  // Screen stories live under `Screens/` (04 §6.2). They pass a fixture
  // view-model and callback props as args. There is no data loading.
  const { Story } = defineMeta({
    title: "Screens/DemoScreen",
    component: DemoScreen,
    parameters: { status: "draft" },
    args: { viewModel: demoScreenFixtures.idle, onAsk: fn() },
  });
</script>

<Story name="Idle" />

<Story name="Waiting" args={{ viewModel: demoScreenFixtures.waiting }} />
