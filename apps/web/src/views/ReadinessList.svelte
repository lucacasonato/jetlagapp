<!--
  The readiness checks of a lobby (03 §4.4): one row per check, and one per
  player for a check that a player does not pass. Rows that block the start
  come first, then warnings, then what is fine. Each row says its state in
  words as well as an icon. A view: rows in, nothing out.
-->
<script lang="ts">
  import { Icon, List, ListItem, ListSection } from "@jetlag/ui";
  import type { ReadinessItem } from "./lobby.ts";

  interface Props {
    items: readonly ReadinessItem[];
  }

  const { items }: Props = $props();

  const GROUPS = [
    { status: "blocked", icon: "ui.error", header: "lobby.readiness.group.blocked" },
    { status: "warn", icon: "ui.warning", header: "lobby.readiness.group.warn" },
    { status: "ok", icon: "ui.success", header: "lobby.readiness.group.ok" },
  ] as const;

  const groups = $derived(
    GROUPS.map((group) => ({
      ...group,
      items: items.filter((item) => item.status === group.status),
    })).filter((group) => group.items.length > 0),
  );
</script>

<div data-testid="readiness">
  <List label={{ key: "lobby.readiness.heading" }}>
    {#each groups as group (group.status)}
      <ListSection header={{ key: group.header }} inset={false}>
        {#each group.items as item (item.id)}
          <ListItem
            title={item.status === "ok" ? item.title : item.detail ?? item.title}
            subtitle={item.player ?? (item.status === "ok" ? item.detail : item.title)}
          >
            {#snippet leading()}
              <!-- A row is a list item, so its test hooks sit on its icon. -->
              <span
                class="icon"
                data-testid="readiness-row"
                data-check={item.id}
                data-status={item.status}
              >
                <Icon name={group.icon} size="md" label={{ key: group.header }} />
              </span>
            {/snippet}
          </ListItem>
        {/each}
      </ListSection>
    {/each}
  </List>
</div>

<style>
  .icon {
    display: inline-flex;
  }

  .icon[data-status="ok"] {
    color: var(--wp-sys-status-success-fg);
  }

  .icon[data-status="warn"] {
    color: var(--wp-sys-status-warning-fg);
  }

  .icon[data-status="blocked"] {
    color: var(--wp-sys-status-danger-fg);
  }
</style>
