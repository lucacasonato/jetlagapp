<!--
  A die that shows a result (04 §5.9.9; RULES-08, RULES-10b). It does not roll.
  The result of a game roll is the server's (D4), or a roll of a physical die
  that a player typed in. The component shows `result` and where it came from
  (`source`), and offers the two ways to get one: "Roll for me" (`onRoll`,
  waits while `rolling`) and "Enter a physical roll" (`onEnter`, six buttons).
  While it waits, the die turns. That is only movement: it never shows a
  number that is not the result.

  A face in `noEffectOn` says "No effect" (the card is spent and nothing
  happens), as the casting rules of Endless Tumble and Jammed Door do. A face
  can carry its own outcome text in `outcomes`. The result is announced once.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import Tag from "../display/Tag.svelte";
  import type { TextContent } from "../msg.ts";
  import { FACE_PIPS, faceName } from "./dice.ts";

  interface Props {
    /** What the roll is for. */
    label: TextContent;
    /** The result, or `null` before there is one. */
    result: number | null;
    /** Who rolled: the server, or a player with a physical die. */
    source?: "server" | "physical" | undefined;
    /** The server is rolling: waiting for the result. */
    rolling?: boolean | undefined;
    /** Faces after which nothing happens. */
    noEffectOn?: readonly number[] | undefined;
    /** What a face means, by face. */
    outcomes?: Readonly<Record<number, TextContent>> | undefined;
    /** Offer "Roll for me". */
    onRoll?: (() => void) | undefined;
    /** Offer "Enter a physical roll". */
    onEnter?: ((face: number) => void) | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
  }

  const {
    label,
    result,
    source,
    rolling = false,
    noEffectOn = [],
    outcomes = {},
    onRoll,
    onEnter,
    disabled = false,
    disabledReason,
  }: Props = $props();

  const messages = getMessagesContext();
  const phase = $derived(result !== null ? "result" : rolling ? "rolling" : "idle");
  const faces = [1, 2, 3, 4, 5, 6];
  const noEffect = $derived(result !== null && noEffectOn.includes(result));
  const outcome = $derived(result === null ? undefined : outcomes[result]);
  let entering = $state(false);
  let pick = $state<number | undefined>(undefined);
  const ids = $props.id();

  const name = $derived(
    messages.resolve(
      result === null
        ? { key: rolling ? "game.dice.labelRolling" : "game.dice.labelIdle", params: { label: messages.resolve(label) } }
        : { key: "game.dice.labelResult", params: { label: messages.resolve(label), face: result } },
    ),
  );

  function submit(): void {
    if (pick === undefined) return;
    onEnter?.(pick);
    entering = false;
    pick = undefined;
  }
</script>

<section class="dice" aria-labelledby={`${ids}-name`} data-state={phase} data-no-effect={noEffect || undefined}>
  <div class="head">
    <Text msg={label} role="callout" tone="secondary" id={`${ids}-name`} />
  </div>

  <div class="stage">
    <span class="die" data-state={phase} role="img" aria-label={name} aria-busy={rolling}>
      {#if result !== null}
        <span class="face" data-face={faceName(result)} aria-hidden="true">
          {#each FACE_PIPS[result] ?? [] as place (place)}
            <span class="pip" data-place={place}></span>
          {/each}
        </span>
      {:else}
        <span class="face blank" aria-hidden="true">
          <Icon name="dice.die" size="xl" />
        </span>
      {/if}
    </span>

    <div class="result" role="status">
      {#if result !== null}
        <Text msg={{ key: "game.dice.result", params: { face: result } }} role="title2" numeric />
        {#if source !== undefined}
          <Tag
            tone="neutral"
            icon={source === "server" ? "card.deck" : "dice.die"}
            label={{ key: source === "server" ? "game.dice.source.server" : "game.dice.source.physical" }}
          />
        {/if}
        {#if noEffect}
          <Tag tone="warning" icon="ui.info" label={{ key: "game.dice.noEffect" }} />
        {:else if outcome !== undefined}
          <Text msg={outcome} role="bodyStrong" />
        {/if}
      {:else if rolling}
        <Text msg={{ key: "game.dice.rolling" }} role="bodyStrong" />
      {/if}
    </div>
  </div>

  {#if result === null && !rolling}
    <div class="actions">
      {#if onRoll !== undefined}
        <Button label={{ key: "game.dice.roll" }} size="lg" {disabled} {disabledReason} onPress={onRoll} />
      {/if}
      {#if onEnter !== undefined && !entering}
        <Button label={{ key: "game.dice.enter" }} variant="secondary" size="lg" {disabled} {disabledReason} onPress={() => (entering = true)} />
      {/if}
    </div>

    {#if entering && onEnter !== undefined}
      <fieldset class="entry">
        <legend><Text msg={{ key: "game.dice.entryLegend" }} role="label" tone="secondary" as="span" /></legend>
        <div class="faces">
          {#each faces as face (face)}
            <span class="choice">
              <Pressable label={{ key: "game.dice.face", params: { face } }} pressed={pick === face} onPress={() => (pick = face)} radius="md">
                <span class="mini" data-picked={pick === face || undefined} aria-hidden="true">
                  <Text msg={{ key: "game.dice.result", params: { face } }} role="title3" tone="inherit" numeric />
                </span>
              </Pressable>
            </span>
          {/each}
        </div>
        <Button label={{ key: "game.dice.useResult" }} size="lg" disabled={pick === undefined} onPress={submit} />
      </fieldset>
    {/if}
  {/if}
</section>

<style>
  .dice {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .stage {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-400);
  }

  .die {
    display: inline-flex;
    flex: none;
  }

  .face {
    position: relative;
    display: grid;
    grid-template: repeat(3, 1fr) / repeat(3, 1fr);
    box-sizing: border-box;
    inline-size: 5rem;
    block-size: 5rem;
    padding: var(--wp-space-200);
    border: var(--wp-border-frame-card) solid var(--wp-sys-card-frame);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-badge-field);
    color: var(--wp-sys-surface-badge-frame);
  }

  .face.blank {
    place-items: center;
    opacity: 0.8;
  }

  .die[data-state="rolling"] .face {
    animation: tumble var(--wp-motion-duration-deliberate) linear infinite;
  }

  .die[data-state="rolling"] .face {
    border-style: dashed;
  }

  @keyframes tumble {
    from {
      transform: rotate(0deg);
    }

    to {
      transform: rotate(360deg);
    }
  }

  .pip {
    place-self: center;
    inline-size: 0.75rem;
    block-size: 0.75rem;
    border-radius: var(--wp-radius-pill);
    background: currentColor;
  }

  .pip[data-place="tl"] {
    grid-area: 1 / 1;
  }

  .pip[data-place="tc"] {
    grid-area: 1 / 2;
  }

  .pip[data-place="tr"] {
    grid-area: 1 / 3;
  }

  .pip[data-place="ml"] {
    grid-area: 2 / 1;
  }

  .pip[data-place="mc"] {
    grid-area: 2 / 2;
  }

  .pip[data-place="mr"] {
    grid-area: 2 / 3;
  }

  .pip[data-place="bl"] {
    grid-area: 3 / 1;
  }

  .pip[data-place="bc"] {
    grid-area: 3 / 2;
  }

  .pip[data-place="br"] {
    grid-area: 3 / 3;
  }

  .result {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-300);
    min-inline-size: 0;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .entry {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
  }

  .faces {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .choice :global(.pressable) {
    display: block;
  }

  .mini {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: var(--wp-size-target-primary);
    block-size: var(--wp-size-target-primary);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
  }

  .mini[data-picked] {
    border-color: var(--wp-accent);
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    box-shadow: 0 0 0 var(--wp-border-frame-chip) var(--wp-accent);
  }
</style>
