<!--
  The unlock challenge (04 §5.4; V2-8): the player proves they own the game by
  reading a word from the rulebook. It shows the prompt AUTH-04 issues
  (`component`, `page`, `line`, `word` and the id of the line-counting rule),
  takes the answer and reports it. Nothing is checked here: the answer goes to
  `onSubmit` and the server's reply comes back as `state`.

  States: `idle` (typing is local), `verifying`, `wrong` (the message and a
  short shake), `lockedOut` (the server's cooldown or lockout, as a Countdown
  that needs a ClockProvider; without a `challenge`, since a block can start
  before one was issued) and `success` (the "Unlocked" banner). With `pinned`
  the component fills the height it is given and keeps the buttons at the foot
  of it, over the content that scrolls (a phone screen). The parent sets
  `--wp-unlock-gutter` to its own side padding so the foot reaches the edges. The
  instructions are plain text, there is no time limit on typing, and the
  outcome is announced. The component and the rule are named by the catalog
  (`unlock.component.*`, `unlock.lineRule.*`).
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Button from "../actions/Button.svelte";
  import Tag from "../display/Tag.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import TextField from "../inputs/TextField.svelte";
  import Countdown from "../time/Countdown.svelte";

  interface Props {
    product: "base" | "exp1";
    /** What the server issued (05 §6.5). Absent while locked out and nothing was issued. */
    challenge?:
      | {
        readonly component: string;
        readonly page: number;
        readonly line: number;
        readonly word: number;
        readonly lineRule: string;
      }
      | undefined;
    /** Tries left before a cooldown, when the server says. */
    attemptsLeft?: number | undefined;
    /** Swaps left today. Without it there is no swap count. */
    skipsRemaining?: number | undefined;
    state?: "idle" | "verifying" | "wrong" | "lockedOut" | "success";
    /** When the cooldown or lockout ends, while `lockedOut`. */
    blockedUntil?: Temporal.Instant | undefined;
    onSubmit: (answer: string) => void;
    /** "Get a different question". Without it there is no such button. */
    onNewQuestion?: (() => void) | undefined;
    /** "Get a different question" is waiting for the server. */
    swapping?: boolean;
    /** Keep the buttons at the foot of the screen. */
    pinned?: boolean;
    /** The way out of a lockout ("Unlock later"). Without it there is none. */
    onLeave?: (() => void) | undefined;
    /** The typed word. Bind it to keep it when the page is drawn again. */
    answer?: string;
  }

  let {
    product,
    challenge,
    attemptsLeft,
    skipsRemaining,
    state: phase = "idle",
    blockedUntil,
    onSubmit,
    onNewQuestion,
    swapping = false,
    pinned = false,
    onLeave,
    answer = $bindable(""),
  }: Props = $props();

  const uid = $props.id();
  const announcer = getAnnouncer();

  let field = $state<HTMLInputElement | undefined>();
  let last: string | undefined;

  $effect(() => {
    const was = last;
    last = phase;
    if (was === undefined || phase === was) return;
    if (phase === "lockedOut") {
      announcer.announce({ key: "unlock.challenge.lockedOut" }, { politeness: "assertive" });
    }
    if (phase === "success") announcer.announce({ key: "unlock.success.title" });
    // A wrong word stays in the field, selected, to be fixed or replaced.
    if (phase === "wrong") {
      field?.focus();
      field?.select();
    }
  });

  const locked = $derived(phase === "lockedOut" || phase === "success");
  const busy = $derived(phase === "verifying");
  // The catalog names each component and each line rule (unlock.* is dynamic).
  const prompt = $derived(
    challenge === undefined ? undefined : {
      key: "unlock.challenge.prompt",
      params: {
        component: { key: `unlock.component.${challenge.component}` },
        page: challenge.page,
        line: challenge.line,
        word: challenge.word,
      },
    },
  );

  function submit(): void {
    const value = answer.trim();
    if (value === "" || locked || busy) return;
    onSubmit(value);
  }
</script>

<section class="challenge" data-state={phase} data-pinned={pinned || undefined} aria-labelledby="{uid}-title">
  {#if phase === "success"}
    <Heading msg={{ key: "unlock.intro.title" }} level={2} id="{uid}-title" />
    <Banner tone="success" title={{ key: "unlock.success.title" }} body={{ key: "unlock.success.body" }} />
  {:else if phase === "lockedOut"}
    <div class="stack" data-pinned={pinned || undefined}>
      <Heading msg={{ key: "unlock.challenge.lockedOutTitle" }} level={2} id="{uid}-title" />
      {#if blockedUntil !== undefined}
        <Countdown kind="cooldown" basis="wall" calm compact showLabel label={{ key: "unlock.challenge.cooldown" }} deadline={blockedUntil} size="xl" />
      {/if}
      {#if onLeave !== undefined}
        <div class="foot" data-pinned={pinned || undefined}>
          <Button label={{ key: "unlock.challenge.leave" }} variant="primary" size="lg" fullWidth onPress={onLeave} />
        </div>
      {/if}
    </div>
  {:else}
    <Heading msg={{ key: "unlock.intro.title" }} level={2} id="{uid}-title" />
    <span class="product"><Tag label={{ key: product === "base" ? "unlock.product.base" : "unlock.product.exp1" }} /></span>
    <div class="stack" data-pinned={pinned || undefined}>
      {#if phase === "wrong"}
        <Banner tone="warning" title={{ key: "unlock.answer.wrong" }} />
      {/if}
      <Text msg={{ key: "unlock.intro.body" }} role="body" as="p" />
      {#if prompt !== undefined && challenge !== undefined}
        <div
          class="prompt"
          data-testid="unlock-prompt"
          data-component={challenge.component}
          data-page={challenge.page}
        >
          <VisuallyHidden><Text msg={prompt} role="body" numeric /></VisuallyHidden>
          <div aria-hidden="true">
            <Text msg={{ key: `unlock.componentTitle.${challenge.component}` }} role="callout" tone="secondary" as="p" />
            <dl class="position">
              <div class="cell">
                <dt><Text msg={{ key: "unlock.challenge.page" }} role="callout" tone="secondary" /></dt>
                <dd><Text msg={{ key: "unlock.challenge.number", params: { n: challenge.page } }} role="timerL" numeric /></dd>
              </div>
              <div class="cell">
                <dt><Text msg={{ key: "unlock.challenge.line" }} role="callout" tone="secondary" /></dt>
                <dd><Text msg={{ key: "unlock.challenge.number", params: { n: challenge.line } }} role="timerL" numeric /></dd>
              </div>
              <div class="cell">
                <dt><Text msg={{ key: "unlock.challenge.word" }} role="callout" tone="secondary" /></dt>
                <dd><Text msg={{ key: "unlock.challenge.number", params: { n: challenge.word } }} role="timerL" numeric /></dd>
              </div>
            </dl>
          </div>
          <Text msg={{ key: `unlock.lineRule.${challenge.lineRule}` }} role="callout" tone="secondary" as="p" />
        </div>
      {/if}

      <form
        class="form"
        data-shake={phase === "wrong" || undefined}
        onsubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label={{ key: "unlock.answer.label" }}
          bind:value={answer}
          bind:element={field}
          disabled={busy}
          autocomplete="off"
          enterkeyhint="go"
        />
        {#if attemptsLeft !== undefined}
          <Text msg={{ key: "unlock.challenge.attempts", params: { count: attemptsLeft } }} role="caption" tone="secondary" as="p" />
        {/if}
        <div class="foot" data-pinned={pinned || undefined}>
          <span class="actions">
            <Button
              label={{ key: "unlock.answer.submit" }}
              variant="primary"
              size="lg"
              fullWidth
              loading={busy}
              disabled={answer.trim() === ""}
              onPress={submit}
            />
            {#if onNewQuestion !== undefined}
              <Button
                label={skipsRemaining === undefined
                  ? { key: "unlock.skip.button" }
                  : { key: "unlock.skip.withCount", params: { count: skipsRemaining } }}
                variant="tertiary"
                size="lg"
                fullWidth
                loading={swapping}
                disabled={busy || skipsRemaining === 0}
                onPress={onNewQuestion}
              />
            {/if}
          </span>
        </div>
      </form>
    </div>
  {/if}
</section>

<style>
  .challenge {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    max-inline-size: 28rem;
  }

  .challenge[data-pinned] {
    flex: 1;
    max-inline-size: none;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .stack[data-pinned] {
    flex: 1;
  }

  .product {
    align-self: flex-start;
  }

  .prompt {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .position {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--wp-space-200);
    margin: 0;
  }

  .cell {
    display: flex;
    flex-direction: column;
  }

  .cell dd,
  .cell dt {
    margin: 0;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .stack[data-pinned] .form {
    flex: 1;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .foot {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  /* Over the scrolling page, at the bottom of the screen. */
  .foot[data-pinned] {
    position: sticky;
    inset-block-end: 0;
    margin-block-start: auto;
    margin-inline: calc(-1 * var(--wp-unlock-gutter, 0px));
    padding: var(--wp-space-200) var(--wp-unlock-gutter, 0px);
    background: var(--wp-sys-surface-base);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .form[data-shake] {
    animation: shake calc(var(--wp-motion-duration-slow)) ease-in-out 1;
  }

  @keyframes shake {
    20% {
      transform: translateX(-6px);
    }
    40% {
      transform: translateX(6px);
    }
    60% {
      transform: translateX(-4px);
    }
    80% {
      transform: translateX(4px);
    }
  }
</style>
