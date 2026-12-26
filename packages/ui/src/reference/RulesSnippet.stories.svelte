<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { flowMessages, rulesRadius } from "@jetlag/fixtures/messages";
  import { userText } from "../msg.ts";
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

<!-- A size table, a diagram, a quote and the note about the player map. -->
<Story name="Rich blocks">
  {#snippet template()}
    <RulesSnippet
      title={flowMessages.rules.title}
      blocks={[
        { type: "banner", text: userText("The game's player map decides what counts.") },
        { type: "p", text: flowMessages.rules.paragraph },
        {
          type: "table",
          rows: [
            [{ type: "size", size: "small" }, { type: "text", text: userText("Spans a town; lasts 4 to 8 hours.") }],
            [{ type: "size", size: "medium" }, { type: "text", text: userText("Spans a metro area; lasts about a day.") }],
            [{ type: "size", size: "large" }, { type: "text", text: userText("Spans a country; lasts 2 to 4 days.") }],
          ],
        },
        {
          type: "image",
          src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='160'%3E%3Crect width='320' height='160' fill='%23c33'/%3E%3Ccircle cx='160' cy='80' r='60' fill='%23483'/%3E%3C/svg%3E",
          alt: userText("A radar circle inside the hider's possible area"),
        },
        { type: "quote", items: [userText("First verse"), userText("Second verse")] },
      ]}
    />
  {/snippet}
</Story>
