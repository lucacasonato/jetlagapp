<!--
  A short list with a mark on each line (view): a check for what the unlock
  gives or allows, a lock for what it still holds back.
-->
<script lang="ts">
  import { Heading, Icon, Text, type TextContent } from "@jetlag/ui";

  interface Props {
    title: TextContent;
    items: readonly TextContent[];
    level?: 2 | 3;
    mark?: "check" | "lock";
  }

  const { title, items, level = 3, mark = "check" }: Props = $props();
</script>

<div class="benefits" data-testid="unlock-benefits" data-mark={mark}>
  <Heading msg={title} {level} />
  <ul class="list">
    {#each items as item, index (index)}
      <li class="item">
        <span class="mark"><Icon name={mark === "check" ? "ui.check" : "ui.lock"} size="md" /></span>
        <Text msg={item} role="body" />
      </li>
    {/each}
  </ul>
</div>

<style>
  .benefits {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .item {
    display: flex;
    gap: var(--wp-space-200);
    align-items: flex-start;
  }

  .mark {
    display: inline-flex;
    flex: none;
    color: var(--wp-sys-status-success-fg);
  }

  [data-mark="lock"] .mark {
    color: var(--wp-sys-text-secondary);
  }
</style>
