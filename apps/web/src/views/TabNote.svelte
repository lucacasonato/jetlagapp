<!--
  A short note as the whole body of a tab: what the Hand or Questions tab says
  until the run gives it something to show. A view (V2-17).
-->
<script lang="ts">
  import { Stack, Text, type TextContent } from "@jetlag/ui";

  interface Props {
    body: TextContent;
  }

  const { body }: Props = $props();
</script>

<div class="note" data-testid="tab-note">
  <Stack padding="400">
    <Text msg={body} role="body" tone="secondary" />
  </Stack>
</div>

<style>
  .note {
    inline-size: 100%;
    max-inline-size: 40rem;
  }
</style>
