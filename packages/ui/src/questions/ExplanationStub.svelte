<!--
  Story stand-in for AnswerExplanationVisual, which belongs to the map
  components (DS-10b). A dashed frame with a line of text.
-->
<script lang="ts">
  import { questionMessages } from "@jetlag/fixtures/messages";
  import Text from "../foundations/Text.svelte";

  interface Props {
    compact?: boolean;
  }

  const { compact = false }: Props = $props();
</script>

<div class="stub" data-compact={compact || undefined}>
  <Text msg={questionMessages.explain.diagram} role="caption" tone="secondary" />
</div>

<style>
  .stub {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-block-size: 8rem;
    padding: var(--wp-space-300);
    border: var(--wp-border-frame-chip) dashed var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .stub[data-compact] {
    min-block-size: 4rem;
  }
</style>
