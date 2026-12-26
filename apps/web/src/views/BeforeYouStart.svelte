<!--
  "Before you start" (03 §4.4): a short rules card for everyone. Each line
  opens the page of the rules it comes from. A view: lines in, a press out.
-->
<script lang="ts">
  import { Card, Heading, List, ListItem, Stack } from "@jetlag/ui";
  import type { BeforeLine } from "./lobby.ts";

  interface Props {
    lines: readonly BeforeLine[];
    onOpen: (href: string) => void;
  }

  const { lines, onOpen }: Props = $props();
</script>

<section data-testid="before-you-start">
  <Card variant="outlined">
    <Stack gap="200">
      <Heading msg={{ key: "lobby.before.heading" }} level={2} />
      <List label={{ key: "lobby.before.heading" }}>
        {#each lines as line (line.id)}
          <ListItem title={line.text} onPress={() => onOpen(line.href)} />
        {/each}
      </List>
    </Stack>
  </Card>
</section>

