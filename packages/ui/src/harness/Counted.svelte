<!--
  Story harness: gives its content a `press` callback and shows how many
  presses came through, so interaction tests can see whether an action ran.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { waiting } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";

  interface Props {
    children: Snippet<[() => void]>;
  }

  const { children }: Props = $props();

  let count = $state(0);
</script>

<Stack gap="200" align="start">
  {@render children(() => (count += 1))}
  <span data-testid="count"><Text msg={waiting(count)} role="callout" numeric /></span>
</Stack>
