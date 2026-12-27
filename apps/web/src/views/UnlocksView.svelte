<!--
  Unlocks (03 §2.5, P3): the copies of the game the player has proved they
  own, and what each one gives, as rows. A copy that is not unlocked is
  neutral: a way to unlock it, not a warning. A view: props in, callbacks out.
-->
<script lang="ts">
  import { Button, Icon, List, ListItem, ListSection, Text } from "@jetlag/ui";
  import SettingsPage from "./SettingsPage.svelte";
  import type { UnlockRow } from "./profile.ts";

  interface Props {
    rows: readonly UnlockRow[];
    onOpen: (path: string) => void;
  }

  const { rows, onOpen }: Props = $props();
</script>

<SettingsPage name="profile-unlocks" title={{ key: "profile.unlocks.title" }}>
  <List label={{ key: "profile.unlocks.title" }}>
    <ListSection>
      {#each rows as row (row.product)}
        <ListItem
          title={{ key: `unlock.product.${row.product}` }}
          subtitle={{ key: row.product === "base" ? "profile.unlocks.baseBody" : "profile.unlocks.expansionBody" }}
        >
          {#snippet trailing()}
            <span data-testid={`unlock-${row.product}`} data-unlocked={row.unlocked}>
              {#if row.unlocked}
                <span class="state">
                  <Icon name="ui.check" size="sm" />
                  <Text msg={{ key: "unlock.state.unlocked" }} role="callout" tone="secondary" />
                </span>
              {:else}
                <Button
                  label={{ key: "profile.unlocks.unlock" }}
                  variant="secondary"
                  onPress={() => onOpen(row.path)}
                />
              {/if}
            </span>
          {/snippet}
        </ListItem>
      {/each}
    </ListSection>
  </List>
</SettingsPage>

<style>
  .state {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }
</style>
