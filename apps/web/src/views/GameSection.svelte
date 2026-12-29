<!--
  A section of the Game tab: a level 2 heading over its content, the same gap
  between them in every section. A view: it renders what it is given (V2-17).
-->
<script lang="ts">
  import { Heading, Stack, type TextContent } from "@jetlag/ui";
  import type { Snippet } from "svelte";

  interface Props {
    title: TextContent;
    children: Snippet;
  }

  const { title, children }: Props = $props();
</script>

<section>
  <Stack gap="200">
    <Heading msg={title} level={2} />
    {@render children()}
  </Stack>
</section>
