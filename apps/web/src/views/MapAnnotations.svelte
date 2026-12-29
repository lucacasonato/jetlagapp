<!--
  The seekers' drawing on the in-game map (02 §4.6): the annotation layer, the
  toolbar while the tools are open, and the editor sheet. It goes inside the
  map view (`MapView`'s children). It holds what a drawing session is, and
  nothing that outlives it: the tool, the unfinished shape and which note is
  being edited. The annotations, the selection and the undo history are the
  screen's (`AnnotationController`). A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    type AnnotationDraft,
    type AnnotationInput,
    AnnotationEditor,
    AnnotationLayer,
    type AnnotationPlacement,
    type AnnotationShape,
    AnnotationToolbar,
    type AnnotationTool,
    closeDraft,
    describeAnnotation,
    measuredM,
    undoDraft,
  } from "@jetlag/ui";

  interface Props {
    /** The annotations as they are. */
    annotations: readonly AnnotationInput[];
    /** What the layer draws (a switched-off ruled-out area as a note). */
    drawn: readonly AnnotationInput[];
    selected: string | undefined;
    /** The drawing tools are open. */
    open: boolean;
    canUndo: boolean;
    stationName: (id: string) => string | undefined;
    /** Open the editor on this annotation. `n` makes the same ask count twice. */
    edit?: { id: string; n: number } | undefined;
    onSelect: (id: string | undefined) => void;
    onCreate: (shape: AnnotationShape) => void;
    onUpdate: (id: string, shape: AnnotationShape) => void;
    onDelete: (id: string) => void;
    onUndo: () => void;
  }

  const {
    annotations,
    drawn,
    selected,
    open,
    canUndo,
    stationName,
    edit,
    onSelect,
    onCreate,
    onUpdate,
    onDelete,
    onUndo,
  }: Props = $props();

  let tool = $state<AnnotationTool | undefined>();
  let draft = $state<AnnotationDraft | undefined>();
  let hovered = $state<string | undefined>();

  /** What the editor works on: a new shape (no id) or an existing annotation. */
  let editing = $state<{ shape: AnnotationShape; id?: string | undefined } | undefined>();
  let editorOpen = $state(false);

  // Closing the tools drops the tool and what was half drawn.
  $effect(() => {
    if (!open) {
      tool = undefined;
      draft = undefined;
    }
  });

  let editedAt = 0;
  $effect(() => {
    if (edit === undefined || edit.n === editedAt) return;
    editedAt = edit.n;
    const found = annotations.find((a) => a.id === edit.id);
    if (found !== undefined) openEditor(found.shape, found.id);
  });

  function openEditor(shape: AnnotationShape, id?: string): void {
    editing = { shape, id };
    editorOpen = true;
  }

  function place(p: AnnotationPlacement): void {
    switch (p.kind) {
      case "pin":
        openEditor({ kind: "pin", point: p.point, note: null });
        break;
      case "label":
        openEditor({ kind: "label", point: p.point, text: "" });
        break;
      case "station":
        openEditor({ kind: "station", stationId: p.stationId, mark: "cleared", note: null });
        break;
      case "area":
        openEditor({ kind: "area", purpose: "note", ring: p.ring, note: null });
        break;
      case "line":
        onCreate({ kind: "line", points: p.points, note: null });
        break;
    }
  }

  function done(): void {
    const area = closeDraft(draft);
    draft = undefined;
    tool = undefined;
    if (area !== undefined) place(area);
  }

  function undo(): void {
    if (draft !== undefined) {
      draft = undoDraft(draft);
      return;
    }
    onUndo();
  }

  const current = $derived(annotations.find((a) => a.id === selected));
  const undoable = $derived(draft !== undefined || canUndo);
</script>

<AnnotationLayer
  annotations={drawn}
  {selected}
  bind:hovered
  {tool}
  bind:draft
  {onSelect}
  onPlace={place}
/>
{#if open}
  <AnnotationToolbar
    {tool}
    canUndo={undoable}
    measured={measuredM(draft)}
    selection={current === undefined ? undefined : describeAnnotation(current, stationName)}
    onTool={(t) => {
      tool = t;
      if (t !== undefined) onSelect(undefined);
    }}
    onUndo={undo}
    onDone={done}
    onEdit={() => {
      if (current !== undefined) openEditor(current.shape, current.id);
    }}
    onDelete={() => {
      if (current !== undefined) onDelete(current.id);
    }}
    onDeselect={() => onSelect(undefined)}
  />
{/if}
{#if editing !== undefined}
  <AnnotationEditor
    bind:open={editorOpen}
    shape={editing.shape}
    existing={editing.id !== undefined}
    stationName={editing.shape.kind === "station" ? stationName(editing.shape.stationId) : undefined}
    onSave={(shape) => {
      const id = editing?.id;
      if (id === undefined) onCreate(shape);
      else onUpdate(id, shape);
    }}
    onDelete={() => {
      if (editing?.id !== undefined) onDelete(editing.id);
    }}
  />
{/if}
