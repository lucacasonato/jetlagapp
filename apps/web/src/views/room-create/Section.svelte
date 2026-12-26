<!--
  One section of the create-room page (03 §4.2): a heading and its fields. On a
  narrow screen the step title is in the stepper header, so the heading is
  hidden there; on a wide page every section carries its own.
-->
<script lang="ts">
  import { Heading, Stack, type TextContent } from "@jetlag/ui";
  import type { Snippet } from "svelte";

  interface Props {
    id: string;
    title: TextContent;
    /** Draw the heading (wide page). */
    heading: boolean;
    children: Snippet;
  }

  const { id, title, heading, children }: Props = $props();
</script>

<section class="section" data-testid={`step-${id}`} aria-labelledby={heading ? `${id}-title` : undefined}>
  <Stack gap="400">
    {#if heading}
      <Heading id={`${id}-title`} msg={title} level={2} />
    {/if}
    {@render children()}
  </Stack>
</section>

<style>
  .section {
    min-inline-size: 0;
  }
</style>
