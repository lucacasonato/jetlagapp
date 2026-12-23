<!--
  The second step of a guarded action (04 §5.2): Cancel and Confirm side by
  side, with focus on Confirm and the choice announced. It is what a keyboard
  or screen reader user gets in place of a hold, and what `twoStep` shows.
  Escape cancels. A Dialog can replace it once one exists (DS-04b); the
  behaviour and the messages stay the same.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { controlRef } from "../context/control-messages.ts";
  import Inline from "../foundations/Inline.svelte";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import type { TextContent } from "../msg.ts";
  import type { ButtonSize, ButtonVariant } from "./button.ts";
  import ButtonFace from "./ButtonFace.svelte";

  interface Props {
    label: TextContent;
    confirmLabel?: TextContent | undefined;
    variant?: ButtonVariant;
    size?: ButtonSize;
    fullWidth?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }

  const {
    label,
    confirmLabel,
    variant = "primary",
    size = "md",
    fullWidth = false,
    onConfirm,
    onCancel,
  }: Props = $props();

  const messages = getMessagesContext();
  const promptId = $props.id();
  let confirmButton = $state<HTMLButtonElement>();

  $effect(() => {
    confirmButton?.focus();
  });

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") onCancel();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<!-- The group's name is announced when focus moves to Confirm. -->
<Inline gap="200" align="center" role="group" labelledby={promptId}>
  <ButtonFace
    label={controlRef("cancel")}
    variant="secondary"
    {size}
    {fullWidth}
    onPress={onCancel}
  />
  <ButtonFace
    bind:element={confirmButton}
    label={confirmLabel ?? label}
    {variant}
    {size}
    {fullWidth}
    onPress={onConfirm}
  />
</Inline>
<VisuallyHidden id={promptId}>
  <Text msg={controlRef("confirmPrompt", { label: messages.resolve(label) })} />
</VisuallyHidden>
