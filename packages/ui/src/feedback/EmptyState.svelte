<!--
  Nothing to show (04 §5.3). It also covers locked features: the `locked`
  variant uses a lock icon, a one-sentence reason as the body, the action as
  the "Unlock" button and an optional "Why?" link. The title is a heading, so
  a screen reader user can find it, and the action is the next thing to
  reach.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import { type ActionSpec, buttonVariant, noop } from "../internal/actions.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    variant?: "empty" | "locked";
    /** Shown in a hexagon. The locked variant defaults to a lock. */
    icon?: IconName | undefined;
    illustration?: Snippet | undefined;
    title: TextContent;
    body?: TextContent | undefined;
    action?: ActionSpec | undefined;
    /** The "Why?" link of a locked state. */
    onWhy?: (() => void) | undefined;
    /** Heading level of the title. */
    level?: 2 | 3;
  }

  const {
    variant = "empty",
    icon,
    illustration,
    title,
    body,
    action,
    onWhy,
    level = 2,
  }: Props = $props();

  const messages = getMessagesContext();
  const shown = $derived(icon ?? (variant === "locked" ? "ui.lock" : undefined));
</script>

<div class="empty" data-variant={variant}>
  {#if illustration !== undefined}
    <div class="art">{@render illustration()}</div>
  {:else if shown !== undefined}
    <Icon name={shown} size="lg" container="hexagon" />
  {/if}
  <div class="text">
    <Text msg={title} role="title3" as={level === 2 ? "h2" : "h3"} />
    {#if body !== undefined}
      <Text msg={body} role="body" tone="secondary" as="p" />
    {/if}
  </div>
  {#if action !== undefined || (variant === "locked" && onWhy !== undefined)}
    <div class="actions">
      {#if action !== undefined}
        <Button
          label={action.label}
          variant={buttonVariant(action.variant, "primary")}
          disabled={action.disabled ?? false}
          onPress={action.onPress ?? noop}
        />
      {/if}
      {#if variant === "locked" && onWhy !== undefined}
        <Button label={messages.ui.why} variant="tertiary" onPress={onWhy} />
      {/if}
    </div>
  {/if}
</div>

<style>
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    padding: var(--wp-space-800) var(--wp-space-400);
    text-align: center;
  }

  .text {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    max-inline-size: 24rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-200);
  }

  .empty[data-variant="locked"] :global(.icon.hexagon) {
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }
</style>
