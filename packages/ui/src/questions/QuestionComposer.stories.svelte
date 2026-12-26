<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { questionMessages } from "@jetlag/fixtures/messages";
  import Grid from "../foundations/Grid.svelte";
  import DeliveryStub from "./DeliveryStub.svelte";
  import ComposerDemo from "./ComposerDemo.svelte";
  import QuestionComposer from "./QuestionComposer.svelte";
  import { storyDefinition, storyFeatures, storyPins, storyRef } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/QuestionComposer",
    component: QuestionComposer,
    parameters: { status: "beta" },
  });

  const noop = () => {};
</script>

{#snippet queued()}
  <DeliveryStub />
{/snippet}

<!-- A thermometer whose end pin is placed by a press, with the "This question uses" block. -->
<Story name="Thermometer">
  {#snippet template()}
    <ComposerDemo kind="thermometer" />
  {/snippet}
</Story>

<!-- A custom radar distance. The stepper is in the game's units. -->
<Story name="CustomRadar">
  {#snippet template()}
    <ComposerDemo kind="radar" />
  {/snippet}
</Story>

<!-- Inside a sheet: no frame of its own, one full-width send button, and no map version. -->
<Story name="Bare">
  {#snippet template()}
    <Grid columns={1} gap="400" minColumn="card">
      <QuestionComposer
        bare
        question={storyRef("matching")}
        state="valid"
        costPreview={{ cost: { draw: 3, keep: 1 }, repetition: 1 }}
        uses={{ features: storyFeatures(), total: 42, definition: storyDefinition("matching") }}
        onShowOnMap={noop}
        onSend={noop}
      />
    </Grid>
  {/snippet}
</Story>

<!-- Draft, valid, blocked by a curse, queued offline and sending, with the "This question uses" block and a repeat cost. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <Grid columns={2} gap="400" minColumn="card">
      <QuestionComposer
        question={storyRef("matching")}
        state="valid"
        pins={[{ id: "pin-ask", kind: "ask", manual: false }]}
        costPreview={{ cost: { draw: 3, keep: 1 }, repetition: 2 }}
        mapVersion="12"
        uses={{ features: storyFeatures(), total: 42, definition: storyDefinition("matching") }}
        onShowOnMap={noop}
        onPlacePin={noop}
        onSend={noop}
        onCancel={noop}
      />
      <QuestionComposer
        question={storyRef("thermometer")}
        state="draft"
        incompleteReason={{ key: "ask.composer.placeEnd" }}
        pins={[storyPins()[0]!]}
        costPreview={{ cost: { draw: 2, keep: 1 }, repetition: 1 }}
        mapVersion="12"
        onPlacePin={noop}
        onSend={noop}
      />
      <QuestionComposer
        question={storyRef("measuring")}
        state="blocked"
        blockedReason={questionMessages.reason.drained}
        pins={[{ id: "pin-ask", kind: "ask", manual: false }]}
        costPreview={{ cost: { draw: 3, keep: 1 }, repetition: 1 }}
        mapVersion="12"
        uses={{ features: storyFeatures(3), total: 3, definition: storyDefinition("measuring") }}
        onSend={noop}
      />
      <QuestionComposer
        question={storyRef("radar")}
        state="queued"
        pins={[{ id: "pin-ask", kind: "ask", manual: false }]}
        costPreview={{ cost: { draw: 2, keep: 1 }, repetition: 1 }}
        mapVersion="12"
        delivery={queued}
        onSend={noop}
        onCancel={noop}
      />
      <QuestionComposer
        question={storyRef("radar")}
        state="sending"
        pins={[{ id: "pin-ask", kind: "ask", manual: false }]}
        costPreview={{ cost: { draw: 2, keep: 1 }, repetition: 1 }}
        mapVersion="12"
        onSend={noop}
      />
    </Grid>
  {/snippet}
</Story>
