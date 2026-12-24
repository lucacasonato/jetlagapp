<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { flowMessages, rulesRadius } from "@jetlag/fixtures/messages";
  import RulesSnippet from "./RulesSnippet.svelte";
  import type { RulesBlock } from "./rules.ts";

  const { Story } = defineMeta({
    title: "Reference/RulesSnippet",
    component: RulesSnippet,
    parameters: { status: "beta" },
    argTypes: { units: { control: "radio", options: [undefined, "metric", "imperial"] } },
  });

  // The rules value is paired and never converted (V2-2).
  const radius = {
    imperial: { unit: "mi", value: 0.25 },
    metric: { unit: "m", value: 500 },
  } as const;

  function blocks(): RulesBlock[] {
    return [
      { type: "p", text: flowMessages.rules.paragraph },
      { type: "p", text: rulesRadius(radius) },
      { type: "heading", text: flowMessages.rules.heading },
      {
        type: "list",
        ordered: true,
        items: [flowMessages.rules.stepOne, flowMessages.rules.stepTwo, flowMessages.rules.stepThree],
      },
    ];
  }
</script>

<!-- The game's units apply. Set the Units toolbar to see them change. -->
<Story name="Default">
  {#snippet template(args)}
    <RulesSnippet title={flowMessages.rules.title} blocks={blocks()} units={args.units} />
  {/snippet}
</Story>

<!-- Metric, whatever the game uses. The interaction tests read the radius here. -->
<Story name="Metric">
  {#snippet template()}
    <RulesSnippet title={flowMessages.rules.title} blocks={blocks()} units="metric" />
  {/snippet}
</Story>

<!-- Imperial, whatever the game uses. -->
<Story name="Imperial">
  {#snippet template()}
    <RulesSnippet title={flowMessages.rules.title} blocks={blocks()} units="imperial" />
  {/snippet}
</Story>
