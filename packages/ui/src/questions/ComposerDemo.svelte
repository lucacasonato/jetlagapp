<!--
  Story harness for QuestionComposer: a thermometer whose end pin is placed
  by a press, and a custom radar distance that the stepper changes. A readout
  says what was sent. It is not part of the library.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import QuestionComposer from "./QuestionComposer.svelte";
  import type { PinView } from "./questions.ts";
  import { storyDefinition, storyFeatures, storyRef } from "./storydata.ts";

  interface Props {
    kind: "thermometer" | "radar";
  }

  const { kind }: Props = $props();

  // svelte-ignore state_referenced_locally
  const base = storyRef(kind === "thermometer" ? "thermometer" : "radar");
  // svelte-ignore state_referenced_locally
  const question = kind === "radar" ? { id: "radar.choose", category: "radar" as const } : base;
  let distance = $state(5);
  // svelte-ignore state_referenced_locally
  let pins = $state<PinView[]>(kind === "thermometer" ? [{ id: "pin-start", kind: "start", manual: false }] : [{ id: "pin-ask", kind: "ask", manual: false }]);
  let sent = $state("");
  const complete = $derived(kind === "radar" || pins.some((pin) => pin.kind === "end"));
</script>

<Stack gap="300">
  <QuestionComposer
    {question}
    state={complete ? "valid" : "draft"}
    incompleteReason={{ key: "ask.composer.placeEnd" }}
    customDistance={kind === "radar" ? { value: distance, unit: "km", min: 1, max: 50, step: 1 } : undefined}
    {pins}
    costPreview={{ cost: { draw: 2, keep: 1 }, repetition: 1 }}
    mapVersion="12"
    uses={kind === "radar" ? undefined : { features: storyFeatures(), total: 42, definition: storyDefinition("thermometer") }}
    onDistanceChange={(next) => (distance = next)}
    onPlacePin={(pinKind) => (pins = [...pins.filter((pin) => pin.kind !== pinKind), { id: `pin-${pinKind}`, kind: pinKind, manual: true }])}
    onSend={() => (sent = kind === "radar" ? String(distance) : "thermometer")}
    onCancel={() => (sent = "cancelled")}
  />
  <p data-testid="composer-sent"><Text msg={value(sent)} role="caption" /></p>
</Stack>
