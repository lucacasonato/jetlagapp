<!--
  Story harness: the annotation editor, open at the start, with a button to
  open it again and the last saved shape on the page for the tests.
-->
<script lang="ts">
  import { mapMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import AnnotationEditor from "./AnnotationEditor.svelte";
  import type { AnnotationShape } from "./annotation.ts";

  interface Props {
    shape: AnnotationShape;
    existing?: boolean;
    stationName?: string | undefined;
  }

  const { shape, existing = false, stationName }: Props = $props();

  let open = $state(true);
  let saved = $state<AnnotationShape | undefined>();
  let deleted = $state(false);
</script>

<div
  class="stage"
  data-saved={saved === undefined ? "" : JSON.stringify(saved)}
  data-deleted={deleted || undefined}
>
  <Button label={mapMessages.annotation.open} onPress={() => (open = true)} />
</div>

<AnnotationEditor
  bind:open
  shape={saved ?? shape}
  {existing}
  {stationName}
  onSave={(s) => (saved = s)}
  onDelete={() => (deleted = true)}
/>

<style>
  .stage {
    min-block-size: 30rem;
  }
</style>
