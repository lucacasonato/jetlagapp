<!--
  An action (04 §5.2). The variant says how loud it is, the size how big, and
  `confirm` how it is guarded: `hold` is HoldToConfirm, `twoStep` shows
  Cancel and Confirm after the first press. Each look draws it its own way
  (see the spec); the props do not change.

  `loading` keeps the label, shows a spinner and ignores presses. A disabled
  button with a `disabledReason` stays focusable and says why.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import type { TextContent } from "../msg.ts";
  import type { ButtonSize, ButtonVariant, ConfirmMode } from "./button.ts";
  import ButtonFace from "./ButtonFace.svelte";
  import ConfirmPair from "./ConfirmPair.svelte";
  import HoldToConfirm from "./HoldToConfirm.svelte";

  interface Props {
    label: TextContent;
    onPress: () => void;
    variant?: ButtonVariant;
    size?: ButtonSize;
    icon?: IconName | undefined;
    iconPosition?: "start" | "end";
    loading?: boolean;
    disabled?: boolean;
    /** Why it is disabled. Announced and kept focusable. */
    disabledReason?: TextContent | undefined;
    confirm?: ConfirmMode;
    /** Text of the confirming button when it differs from the label. */
    confirmLabel?: TextContent | undefined;
    fullWidth?: boolean;
    element?: HTMLButtonElement | undefined;
  }

  let {
    label,
    onPress,
    variant = "primary",
    size = "md",
    icon,
    iconPosition = "start",
    loading = false,
    disabled = false,
    disabledReason,
    confirm = "none",
    confirmLabel,
    fullWidth = false,
    element = $bindable(),
  }: Props = $props();

  let confirming = $state(false);

  function press(): void {
    if (confirm === "twoStep") confirming = true;
    else onPress();
  }

  function confirmed(): void {
    confirming = false;
    onPress();
  }
</script>

{#if confirm === "hold" && !loading}
  <HoldToConfirm
    {label}
    {variant}
    {size}
    {icon}
    {disabled}
    {disabledReason}
    {fullWidth}
    onConfirm={onPress}
  />
{:else if confirming}
  <ConfirmPair
    {label}
    {confirmLabel}
    {variant}
    {size}
    {fullWidth}
    onConfirm={confirmed}
    onCancel={() => (confirming = false)}
  />
{:else}
  <ButtonFace
    bind:element
    {label}
    {variant}
    {size}
    {icon}
    {iconPosition}
    {loading}
    {disabled}
    {disabledReason}
    {fullWidth}
    onPress={press}
  />
{/if}
