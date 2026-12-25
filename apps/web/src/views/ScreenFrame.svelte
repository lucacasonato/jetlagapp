<!--
  The body of a screen that is not built yet: a placeholder message and the
  route parameters it was opened with. The screens (SCR-*) replace it. A view:
  it takes props and imports no client (V2-17).
-->
<script lang="ts">
  import { Stack, Text, type TextContent } from "@jetlag/ui";

  interface Props {
    body: TextContent;
    /** One line each, such as the ids from the URL. */
    details?: readonly TextContent[];
  }

  const { body, details = [] }: Props = $props();
</script>

<div class="frame" data-testid="screen-frame">
  <Stack gap="300" padding="400">
    <Text msg={body} as="p" />
    {#each details as detail, index (index)}
      <Text msg={detail} role="code" tone="secondary" as="p" />
    {/each}
  </Stack>
</div>

<style>
  .frame {
    inline-size: 100%;
    max-inline-size: 40rem;
  }
</style>
