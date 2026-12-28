<!--
  Story harness for PhotoRedactor: it holds the marks, the tool, the reminder
  and the tick as a controller would, with a button that opens the editor and
  readouts of what was sent, for the tests.
-->
<script lang="ts">
  import { fixturePictures } from "@jetlag/fixtures";
  import { flowMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import PhotoRedactor from "./PhotoRedactor.svelte";
  import { boxBetween, type RedactMark, type RedactTool } from "./redact.ts";

  interface Props {
    initiallyOpen?: boolean;
    /** A photo answer: the reminder, the rule's tick and Send as is. */
    answer?: boolean;
    /** Marks already drawn. */
    marked?: boolean;
    busy?: boolean;
  }

  const { initiallyOpen = false, answer = true, marked = false, busy = false }: Props = $props();

  const PRESET: readonly RedactMark[] = [
    // Over the station sign.
    boxBetween({ x: 0.59, y: 0.19 }, { x: 0.94, y: 0.33 }),
    // Across the street sign.
    {
      kind: "pixelate",
      radius: 0.035,
      points: [
        { x: 0.4, y: 0.41 },
        { x: 0.46, y: 0.405 },
        { x: 0.52, y: 0.41 },
        { x: 0.56, y: 0.405 },
      ],
    },

  ];

  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  // svelte-ignore state_referenced_locally
  let marks = $state<readonly RedactMark[]>(marked ? PRESET : []);
  let tool = $state<RedactTool>("pixelate");
  // svelte-ignore state_referenced_locally
  let reminder = $state(answer && !marked);
  // svelte-ignore state_referenced_locally
  let checked = $state(marked);
  let result = $state("none");

  const { corner } = fixturePictures();
</script>

<Stack gap="300" align="start">
  <Button label={flowMessages.redact.open} onPress={() => (open = true)} />
  <span data-testid="result"><Text msg={value(result)} /></span>
  <span data-testid="tool"><Text msg={value(tool)} /></span>
</Stack>

<PhotoRedactor
  {open}
  src={corner}
  alt={flowMessages.redact.alt}
  {marks}
  {tool}
  {busy}
  reminder={reminder
    ? { title: flowMessages.redact.reminderTitle, body: flowMessages.redact.reminderBody }
    : undefined}
  confirm={answer
    ? { label: flowMessages.redact.confirm, description: flowMessages.redact.rule, checked, hint: flowMessages.redact.hint }
    : undefined}
  sendLabel={answer ? flowMessages.redact.send : flowMessages.redact.done}
  skipLabel={answer ? flowMessages.redact.skip : undefined}
  onTool={(next) => (tool = next)}
  onMark={(mark) => (marks = [...marks, mark])}
  onUndo={() => (marks = marks.slice(0, -1))}
  onReset={() => (marks = [])}
  onSend={() => {
    result = `sent ${marks.length}`;
    open = false;
  }}
  onSkip={answer
    ? () => {
      result = "skipped";
      open = false;
    }
    : undefined}
  onCancel={() => {
    result = "cancelled";
    open = false;
  }}
  onDismissReminder={() => (reminder = false)}
  onConfirm={(next) => (checked = next)}
/>
