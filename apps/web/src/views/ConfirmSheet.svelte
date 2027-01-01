<!--
  A small sheet that asks for an irreversible action with the hold or slide
  control (04 §5.2): the title says what is asked, the control says what it
  does. A view: props in, callbacks out.
-->
<script lang="ts">
  import { HoldToConfirm, Sheet, type TextContent } from "@jetlag/ui";

  interface Props {
    open?: boolean;
    title: TextContent;
    /** The name of the control. */
    label: TextContent;
    /** What confirming does. It shows under the control. */
    consequence: TextContent;
    disabled?: boolean;
    onConfirm: () => void;
    onDismiss?: (() => void) | undefined;
  }

  let { open = $bindable(false), title, label, consequence, disabled = false, onConfirm, onDismiss }: Props = $props();
</script>

<Sheet bind:open {title} size="fit" {onDismiss}>
  <div class="body" data-testid="confirm-sheet">
    <div data-testid="confirm-hold">
      <HoldToConfirm
        {label}
        {consequence}
        variant="destructive"
        fullWidth
        {disabled}
        onConfirm={() => {
          open = false;
          onConfirm();
        }}
      />
    </div>
  </div>
</Sheet>

<style>
  .body {
    box-sizing: border-box;
    inline-size: 100%;
    padding: var(--wp-space-400);
  }
</style>
