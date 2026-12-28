<!--
  A die that shows a result (04 §5.9.9; RULES-08, RULES-10b). It does not roll.
  The result of a game roll is the server's (D4), or a roll of a physical die
  that a player typed in. The component shows `result` and where it came from
  (`source`), and offers the two ways to get one: "Roll for me" (`onRoll`,
  waits while `rolling`) and "Enter a physical roll" (`onEnter`, six buttons).

  While it waits, the die is thrown and tumbles on the table (`DieMotion`).
  When the result arrives it slows onto that face over its last bounces and
  rocks still; only then do the number and the announcement appear. It never
  comes to rest on a face that is not the result. With reduced motion the die
  does not move: the result face fades in.

  A face in `noEffectOn` says "No effect" (the card is spent and nothing
  happens), as the casting rules of Endless Tumble and Jammed Door do. A face
  can carry its own outcome text in `outcomes`. The result is announced once.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import Tag from "../display/Tag.svelte";
  import { reducedMotion } from "../internal/motion.ts";
  import type { TextContent } from "../msg.ts";
  import Die3D from "./Die3D.svelte";
  import { FACE_PIPS } from "./dice.ts";
  import { runFrames } from "./frames.ts";
  import { DIE_IDLE, DieMotion, FACE_REST, type Pose } from "./motion.ts";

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
  const theme = getThemeContext();
  const still = reducedMotion(theme.motion);
  const faces = [1, 2, 3, 4, 5, 6];
  let entering = $state(false);
  let pick = $state<number | undefined>(undefined);
  const ids = $props.id();

  // The motion. `shown` is the face the die rests on once it has landed.
  const initial = untrack(() => result);
  const restOf = (face: number | null) =>
    face === null ? DIE_IDLE : (FACE_REST[face] ?? DIE_IDLE);
  let motion = new DieMotion(restOf(initial));
  let pose = $state<Pose>({ o: restOf(initial), lift: 0, spin: 0 });
  let shown = $state<number | null>(initial);
  let target: number | null = initial;
  let thrown = false;
  let clock = 0;
  let stop: (() => void) | undefined;
  // A tick when the result lands, with the motion or without it.
  const haptics = useHaptics();

  function loop(): void {
    if (stop !== undefined) return;
    const base = clock;
    stop = runFrames((t) => {
      clock = base + t;
      pose = motion.at(clock);
      if (!motion.done) return true;
      if (target !== null) haptics.selection();
      shown = target;
      thrown = false;
      stop = undefined;
      return false;
    });
  }

  function rest(face: number | null): void {
    stop?.();
    if (face !== null && face !== shown) haptics.selection();
    stop = undefined;
    motion = new DieMotion(restOf(face));
    pose = { o: restOf(face), lift: 0, spin: 0 };
    target = face;
    shown = face;
    thrown = false;
  }

  $effect(() => {
    const face = result;
    const waiting = rolling;
    untrack(() => {
      if (still) {
        rest(face);
        return;
      }
      if (face === null) {
        if (!waiting) {
          if (target !== null || thrown) rest(null);
          return;
        }
        if (thrown) return;
        if (target !== null) rest(null);
        thrown = true;
        motion.throw();
        loop();
        return;
      }
      if (face === target) return;
      target = face;
      shown = null;
      motion.settle(face);
      loop();
    });
  });

  $effect(() => () => stop?.());

  const moving = $derived(shown === null && (rolling || result !== null));
  const phase = $derived(shown !== null ? "result" : moving ? "rolling" : "idle");
  const noEffect = $derived(shown !== null && noEffectOn.includes(shown));
  const outcome = $derived(shown === null ? undefined : outcomes[shown]);

  const name = $derived(
    messages.resolve(
      shown === null
        ? { key: moving ? "game.dice.labelRolling" : "game.dice.labelIdle", params: { label: messages.resolve(label) } }
        : { key: "game.dice.labelResult", params: { label: messages.resolve(label), face: shown } },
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
  <Text msg={label} role="callout" tone="secondary" id={`${ids}-name`} />

  <div class="tray">
    <span class="die" data-state={phase} data-still={still || undefined} role="img" aria-label={name} aria-busy={moving}>
      {#key shown}
        <span class="pose">
          <Die3D orientation={pose.o} lift={pose.lift} spin={pose.spin} />
        </span>
      {/key}
    </span>
  </div>

  <div class="result" role="status">
    {#if shown !== null}
      <span class="line">
        <Text msg={{ key: "game.dice.result", params: { face: shown } }} role="title1" numeric />
        {#if source !== undefined}
          <Tag
            tone="neutral"
            icon={source === "server" ? "card.deck" : "dice.die"}
            label={{ key: source === "server" ? "game.dice.source.server" : "game.dice.source.physical" }}
          />
        {/if}
      </span>
      {#if noEffect}
        <Tag tone="warning" icon="ui.info" label={{ key: "game.dice.noEffect" }} />
      {:else if outcome !== undefined}
        <Text msg={outcome} role="bodyStrong" />
      {/if}
    {:else if moving}
      <Text msg={{ key: "game.dice.rolling" }} role="callout" tone="secondary" />
    {/if}
  </div>

  {#if result === null && !rolling}
    {#if !entering}
      <div class="actions">
        {#if onRoll !== undefined}
          <Button label={{ key: "game.dice.roll" }} size="lg" fullWidth {disabled} {disabledReason} onPress={onRoll} />
        {/if}
        {#if onEnter !== undefined}
          <Button label={{ key: "game.dice.enter" }} variant="secondary" size="lg" fullWidth {disabled} {disabledReason} onPress={() => (entering = true)} />
        {/if}
      </div>
    {:else if onEnter !== undefined}
      <fieldset class="entry">
        <legend><Text msg={{ key: "game.dice.entryLegend" }} role="bodyStrong" as="span" /></legend>
        <div class="faces">
          {#each faces as face (face)}
            <span class="choice">
              <Pressable label={{ key: "game.dice.face", params: { face } }} pressed={pick === face} onPress={() => (pick = face)} radius="md">
                <span class="mini" data-picked={pick === face || undefined} aria-hidden="true">
                  {#each FACE_PIPS[face] ?? [] as place (place)}
                    <span class="mini-pip" data-place={place}></span>
                  {/each}
                </span>
              </Pressable>
            </span>
          {/each}
        </div>
        <Button label={{ key: "game.dice.useResult" }} size="lg" fullWidth disabled={pick === undefined} onPress={submit} />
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
    container-type: inline-size;
  }

  /* The table the die lands on. The die sits low so it has room to hop. */
  .tray {
    --die: 4.5rem;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    box-sizing: border-box;
    block-size: calc(var(--die) * 2.4);
    padding-block-end: calc(var(--die) * 0.42);
    border-radius: var(--wp-radius-lg);
    background: radial-gradient(
      ellipse 75% 95% at 50% 35%,
      var(--wp-sys-dice-tray-light),
      var(--wp-sys-dice-tray)
    );
    box-shadow: inset 0 2px 6px color-mix(in srgb, var(--wp-sys-dice-shade) 55%, transparent);
  }

  .die {
    display: block;
  }

  .die[data-still] .pose {
    animation: appear var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  .dice[data-state="idle"] .result {
    display: none;
  }

  .result {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
    justify-content: center;
    text-align: center;
  }

  .line {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-300);
  }

  .actions {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--wp-space-200);
  }

  @container (min-width: 30rem) {
    .actions {
      grid-template-columns: 1fr 1fr;
    }
  }

  .entry {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .entry legend {
    padding: 0;
    margin-block-end: var(--wp-space-300);
  }

  .faces {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: var(--wp-space-200);
  }

  .choice :global(.pressable) {
    display: block;
  }

  .mini {
    display: grid;
    grid-template: repeat(3, 1fr) / repeat(3, 1fr);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: var(--wp-size-target-primary);
    aspect-ratio: 1;
    min-block-size: var(--wp-size-target-min);
    margin-inline: auto;
    padding: 18%;
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    transition: background-color var(--wp-motion-duration-fast), border-color var(--wp-motion-duration-fast);
  }

  .mini[data-picked] {
    border-color: var(--wp-accent);
    background: var(--wp-accent);
    color: var(--wp-on-accent);
  }

  .mini-pip {
    place-self: center;
    inline-size: 70%;
    aspect-ratio: 1;
    border-radius: 50%;
    background: currentColor;
  }

  .mini-pip[data-place="tl"] {
    grid-area: 1 / 1;
  }

  .mini-pip[data-place="tc"] {
    grid-area: 1 / 2;
  }

  .mini-pip[data-place="tr"] {
    grid-area: 1 / 3;
  }

  .mini-pip[data-place="ml"] {
    grid-area: 2 / 1;
  }

  .mini-pip[data-place="mc"] {
    grid-area: 2 / 2;
  }

  .mini-pip[data-place="mr"] {
    grid-area: 2 / 3;
  }

  .mini-pip[data-place="bl"] {
    grid-area: 3 / 1;
  }

  .mini-pip[data-place="bc"] {
    grid-area: 3 / 2;
  }

  .mini-pip[data-place="br"] {
    grid-area: 3 / 3;
  }
</style>
