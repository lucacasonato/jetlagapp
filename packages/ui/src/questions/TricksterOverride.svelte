<!--
  The hider's private control for Curse of the Trickster (04 §5.6, §5.9.13). It
  is a disclosure, "Use Trickster (1 of 3 left)", that reveals the other
  answers. Picking one arms it and asks for a private confirmation; sending
  marks the card on the hider's side only. Seekers know the curse was cast and
  see the same marker on every answer in its window, so this control has no
  effect on what they can tell. Never render it for a seeker.

  `phase`: `available`, `armed` (an option is picked), `used` (this question's
  answer was the override) or `exhausted` (no uses left). Without it the
  component works out `available` and `armed` itself.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Disclosure from "../containers/Disclosure.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { answerMsg } from "./keys.ts";
  import type { AnswerView } from "./questions.ts";

  interface Props {
    usesLeft: number;
    total: number;
    /** The answers other than the computed one. */
    options: readonly AnswerView[];
    phase?: "available" | "armed" | "used" | "exhausted" | undefined;
    expanded?: boolean;
    onOverride: (answer: AnswerView) => void;
  }

  let { usesLeft, total, options, phase, expanded = $bindable(false), onOverride }: Props = $props();

  const messages = getMessagesContext();
  let selected = $state<number | undefined>(undefined);
  const effective = $derived(
    phase === "used" || phase === "exhausted" ? phase : selected !== undefined || phase === "armed" ? "armed" : "available",
  );
  const picked = $derived(selected === undefined ? undefined : options[selected]);
  const title = $derived({ key: "ask.trickster.title", params: { left: usesLeft, total } });
</script>

<div class="trickster" data-state={effective}>
  {#if effective === "used"}
    <p class="line">
      <Icon name="card.curse" size="sm" />
      <Text msg={{ key: "ask.trickster.used" }} role="bodyStrong" tone="inherit" />
    </p>
  {:else if effective === "exhausted"}
    <p class="line">
      <Icon name="card.curse" size="sm" />
      <Text msg={{ key: "ask.trickster.exhausted" }} role="callout" tone="secondary" />
    </p>
  {:else}
    <Disclosure bind:expanded {title} level={4}>
      <div class="options">
        <Text msg={{ key: "ask.trickster.private" }} role="caption" tone="secondary" as="p" />
        <div class="choices" role="group" aria-label={messages.resolve({ key: "ask.trickster.options" })}>
          {#each options as option, index (index)}
            <Button
              label={answerMsg(option)}
              variant={selected === index ? "primary" : "secondary"}
              onPress={() => (selected = index)}
            />
          {/each}
        </div>
        {#if picked !== undefined}
          <div class="confirm" role="group" aria-label={messages.resolve({ key: "ask.trickster.confirmGroup" })}>
            <Text msg={{ key: "ask.trickster.confirm", params: { answer: messages.resolve(answerMsg(picked)) } }} role="callout" as="p" />
            <div class="buttons">
              <Button
                label={{ key: "ask.trickster.send" }}
                variant="destructive"
                onPress={() => {
                  onOverride(picked);
                  selected = undefined;
                }}
              />
              <Button label={{ key: "ask.trickster.back" }} variant="tertiary" onPress={() => (selected = undefined)} />
            </div>
          </div>
        {/if}
      </div>
    </Disclosure>
  {/if}
</div>

<style>
  .trickster {
    box-sizing: border-box;
    border: var(--wp-border-frame-chip) dotted var(--wp-sys-status-warning-fg);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .line {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    margin: 0;
    padding: var(--wp-space-300);
  }

  .options,
  .confirm {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    color: var(--wp-sys-text-primary);
  }

  .choices,
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .confirm {
    padding: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-status-danger-fg);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
  }
</style>
