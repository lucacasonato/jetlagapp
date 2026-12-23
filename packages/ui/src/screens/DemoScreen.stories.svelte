<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages, pendingQuestions } from "@jetlag/fixtures/messages";
  import { fn } from "storybook/test";
  import DemoScreen from "./DemoScreen.svelte";
  import type { DemoScreenViewModel } from "./demo-screen.ts";

  // Screen stories live under `Screens/` (04 §6.2). They pass a fixture
  // view-model and callback props as args. There is no data loading.
  const idle: DemoScreenViewModel = {
    pending: pendingQuestions(0),
    canAsk: true,
    askLabel: fixtureMessages.action.ask,
    askHint: fixtureMessages.screen.hint,
  };
  const waiting: DemoScreenViewModel = {
    ...idle,
    pending: pendingQuestions(2),
    canAsk: false,
  };

  const { Story } = defineMeta({
    title: "Screens/DemoScreen",
    component: DemoScreen,
    parameters: { status: "draft" },
    args: { viewModel: idle, onAsk: fn() },
  });
</script>

<Story name="Idle" />

<Story name="Waiting" args={{ viewModel: waiting }} />
