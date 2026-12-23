<!--
  Story harness: holds the value of a control and shows it as text, so a
  story can bind the control to it and an interaction test can read it back.
-->
<script lang="ts" generics="T">
  import type { Snippet } from "svelte";
  import { untrack } from "svelte";
  import { value as valueMessage } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";

  interface Props {
    initial: T;
    /** The text shown for a value. Defaults to `String`. */
    show?: ((value: T) => string) | undefined;
    children: Snippet<[{ value: T }]>;
  }

  const { initial, show, children }: Props = $props();

  const box = $state({ value: untrack(() => initial) });
</script>

<Stack gap="200" align="stretch">
  {@render children(box)}
  <span data-testid="value">
    <Text msg={valueMessage(show === undefined ? String(box.value) : show(box.value))} role="footnote" tone="secondary" numeric />
  </span>
</Stack>
