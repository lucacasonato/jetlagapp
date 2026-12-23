<!--
  The trigger for choosing or capturing a photo or video (04 §5.2). It is a
  Button that opens the system picker: a file input here, which on a phone
  offers the camera and the photo library. With `capture` it asks for the
  camera directly. The native shells replace it with the bridge's picker
  (TODO(NAT-07a): wire the photo and camera plugin); the props stay.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import type { TextContent } from "../msg.ts";
  import type { ButtonSize, ButtonVariant } from "./button.ts";
  import Button from "./Button.svelte";

  interface Props {
    label: TextContent;
    onPick: (files: File[]) => void;
    accept?: readonly ("image" | "video")[];
    /** Open this camera directly, where the device supports it. */
    capture?: "environment" | "user" | undefined;
    multiple?: boolean;
    variant?: ButtonVariant;
    size?: ButtonSize;
    icon?: IconName | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    fullWidth?: boolean;
  }

  const {
    label,
    onPick,
    accept = ["image"],
    capture,
    multiple = false,
    variant = "secondary",
    size = "md",
    icon = "category.photo",
    disabled = false,
    disabledReason,
    fullWidth = false,
  }: Props = $props();

  let input = $state<HTMLInputElement>();

  function picked(): void {
    const files = Array.from(input?.files ?? []);
    if (files.length > 0) onPick(files);
    // The same file can be picked again.
    if (input !== undefined) input.value = "";
  }
</script>

<input
  bind:this={input}
  hidden
  type="file"
  accept={accept.map((kind) => `${kind}/*`).join(",")}
  {capture}
  {multiple}
  onchange={picked}
/>
<Button
  {label}
  {variant}
  {size}
  {icon}
  {disabled}
  {disabledReason}
  {fullWidth}
  onPress={() => input?.click()}
/>
