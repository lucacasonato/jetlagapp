<!--
  The sheet that pauses the game (03 §8.4): a reason, an optional note and
  "Pause now". Nobody else has to agree, so there is no second confirmation:
  the rules put safety first. On a phone it is a bottom sheet with the button
  at the bottom, on a wide window the side panel of `Sheet`.

  A view: it reports the choice with `onPause` and closes. Whether the server
  took it is the screen's to show (`PauseControl`).
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import TextArea from "../inputs/TextArea.svelte";
  import RadioGroup from "../inputs/RadioGroup.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import { GAME_PAUSE_REASONS, type GamePauseReason, PAUSE_REASON_KEYS } from "./pause.ts";

  interface Props {
    open?: boolean;
    sending?: boolean;
    onPause: (reason: GamePauseReason, note: string | undefined) => void;
  }

  let { open = $bindable(false), sending = false, onPause }: Props = $props();

  const NOTE_LIMIT = 200;
  const options = GAME_PAUSE_REASONS.map((reason) => ({ value: reason, label: { key: PAUSE_REASON_KEYS[reason] } }));

  let reason = $state<string | undefined>("safety");
  let note = $state("");

  // A sheet that opens again starts from the first reason with no note.
  $effect(() => {
    if (open) return;
    reason = "safety";
    note = "";
  });

  function submit(): void {
    const chosen = GAME_PAUSE_REASONS.find((candidate) => candidate === reason);
    if (chosen === undefined) return;
    const trimmed = note.trim();
    onPause(chosen, trimmed === "" ? undefined : trimmed);
    open = false;
  }
</script>

<Sheet bind:open title={{ key: "game.pause.sheet.title" }} size="large">
  <div data-testid="pause-sheet">
    <Stack gap="400" padding="400">
      <Text msg={{ key: "game.pause.openHint" }} role="body" tone="secondary" />
      <RadioGroup label={{ key: "game.pause.sheet.reason" }} {options} bind:value={reason} />
      <TextArea label={{ key: "game.pause.sheet.note" }} bind:value={note} maxlength={NOTE_LIMIT} minRows={2} maxRows={4} />
      <Stack gap="200">
        <Button label={{ key: "game.pause.sheet.confirm" }} size="lg" fullWidth loading={sending} onPress={submit} />
        <Button label={{ key: "game.pause.sheet.cancel" }} variant="tertiary" size="lg" fullWidth onPress={() => (open = false)} />
      </Stack>
    </Stack>
  </div>
</Sheet>
