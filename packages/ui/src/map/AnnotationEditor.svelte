<!--
  The sheet that writes an annotation's words (DS-24, 02 §4.6): a pin's or a
  line's note, a label's text, an area's purpose and note, a station's mark
  and note. It opens for a new pin, label, station mark or area as soon as
  the place is chosen, and for any annotation from Edit.

  `shape` is the annotation as it is (for a new one, with an empty note or
  text and a first mark or purpose); Save reports the changed shape. A label
  needs text, so Save says so when it is empty. Notes are optional and an
  empty note is stored as none. An existing annotation also has Delete.
  Limits are the contract's: 500 characters for a note, 200 for a label.

  A modal sheet: Escape or its close button cancels without a change. On
  phones Save is one full-width button at the bottom; on the web the
  buttons sit at the end with Delete at the start.
-->
<script lang="ts">
  import { ANNOTATION_MARKS, ANNOTATION_POINT_LIMITS, ANNOTATION_PURPOSES } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import RadioGroup from "../inputs/RadioGroup.svelte";
  import TextArea from "../inputs/TextArea.svelte";
  import TextField from "../inputs/TextField.svelte";
  import type { ChoiceOption } from "../inputs/types.ts";
  import Sheet from "../overlays/Sheet.svelte";
  import { useLook } from "../context/look.ts";
  import type { AnnotationMark, AnnotationPurpose, AnnotationShape } from "./annotation.ts";

  interface Props {
    open?: boolean;
    /** The annotation to edit. */
    shape: AnnotationShape;
    /** It exists already: Delete is offered. */
    existing?: boolean;
    /** The station's name, for a station mark. */
    stationName?: string | undefined;
    onSave?: ((shape: AnnotationShape) => void) | undefined;
    onDelete?: (() => void) | undefined;
    onCancel?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    shape,
    existing = false,
    stationName,
    onSave,
    onDelete,
    onCancel,
  }: Props = $props();

  // The fields start from the shape each time the sheet opens.
  let note = $state("");
  let text = $state("");
  let mark = $state<string>("cleared");
  let purpose = $state<string>("note");
  let missingText = $state(false);

  $effect.pre(() => {
    if (!open) return;
    const s = shape;
    note = "note" in s ? s.note ?? "" : "";
    text = s.kind === "label" ? s.text : "";
    mark = s.kind === "station" ? s.mark : "cleared";
    purpose = s.kind === "area" ? s.purpose : "note";
    missingText = false;
  });

  const markOptions: readonly ChoiceOption[] = ANNOTATION_MARKS.map((m) => ({
    value: m,
    label: { key: `maps.annotation.mark.${m}` },
  }));
  const purposeOptions: readonly ChoiceOption[] = ANNOTATION_PURPOSES.map((p) => ({
    value: p,
    label: { key: `maps.annotation.purpose.${p}` },
    description: { key: `maps.annotation.purposeHelp.${p}` },
  }));

  const cleanNote = (): string | null => {
    const trimmed = note.trim();
    return trimmed === "" ? null : trimmed;
  };

  function save(): void {
    const s = shape;
    let next: AnnotationShape;
    switch (s.kind) {
      case "pin":
      case "line":
        next = { ...s, note: cleanNote() };
        break;
      case "area":
        next = { ...s, purpose: purpose as AnnotationPurpose, note: cleanNote() };
        break;
      case "station":
        next = { ...s, mark: mark as AnnotationMark, note: cleanNote() };
        break;
      case "label": {
        const trimmed = text.trim();
        if (trimmed === "") {
          missingText = true;
          return;
        }
        next = { ...s, text: trimmed };
        break;
      }
    }
    onSave?.(next);
    open = false;
  }

  // Phones: one full-width Save at the bottom, where the thumb is, and the
  // sheet's close button is Cancel (iOS and Material sheets). The web: the
  // panel's buttons at the end, Delete at the start.
  const look = useLook();
  const phone = $derived(look.value !== "web");
</script>

<Sheet
  bind:open
  title={{ key: `maps.annotation.editor.title.${shape.kind}` }}
  size="fit"
  onDismiss={() => onCancel?.()}
>
  <form
    class="editor"
    data-annotation-editor={shape.kind}
    onsubmit={(event) => {
      event.preventDefault();
      save();
    }}
  >
    <Stack gap="400">
      {#if shape.kind === "station" && stationName !== undefined}
        <Text
          msg={{ key: "maps.annotation.editor.station", params: { station: stationName } }}
          role="bodyStrong"
        />
      {/if}
      {#if shape.kind === "label"}
        <TextField
          label={{ key: "maps.annotation.editor.text" }}
          bind:value={text}
          maxlength={ANNOTATION_POINT_LIMITS.labelChars}
          required
          enterkeyhint="done"
          error={missingText ? { key: "maps.annotation.editor.textMissing" } : undefined}
          onInput={() => (missingText = false)}
          onSubmit={save}
        />
      {/if}
      {#if shape.kind === "station"}
        <RadioGroup label={{ key: "maps.annotation.editor.mark" }} options={markOptions} bind:value={mark} />
      {/if}
      {#if shape.kind === "area"}
        <RadioGroup label={{ key: "maps.annotation.editor.purpose" }} options={purposeOptions} bind:value={purpose} />
      {/if}
      {#if shape.kind !== "label"}
        <TextArea
          label={{ key: "maps.annotation.editor.note" }}
          bind:value={note}
          maxlength={ANNOTATION_POINT_LIMITS.noteChars}
          minRows={2}
          maxRows={5}
        />
      {/if}
      <div class="buttons" data-look={look.value}>
        <span class="save">
          <Button
            variant="primary"
            label={{ key: "maps.annotation.editor.save" }}
            fullWidth={phone}
            size={phone ? "lg" : "md"}
            onPress={save}
          />
        </span>
        {#if existing}
          <span class="delete">
            <Button
              variant={phone ? "tertiary" : "destructive"}
              icon="feed.trash"
              label={{ key: "maps.annotation.delete" }}
              fullWidth={phone}
              onPress={() => {
                open = false;
                onDelete?.();
              }}
            />
          </span>
        {/if}
      </div>
    </Stack>
  </form>
</Sheet>

<style>
  .buttons {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .buttons[data-look="web"] {
    flex-direction: row-reverse;
    justify-content: flex-start;
  }

  .buttons[data-look="web"] .delete {
    margin-inline-end: auto;
  }

  /* One inset for everything in the sheet: the iOS picker rows drop their
     own inset-group padding, so their text lines up with the title and the
     note. */
  .editor :global(.group[data-look="ios"] .legend),
  .editor :global(.group[data-look="ios"] .row) {
    padding-inline: 0;
  }

  .editor :global(.group[data-look="ios"] .row) {
    border-radius: 0;
  }
</style>
