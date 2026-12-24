<!--
  The unlock challenge (04 §5.4; V2-8): the player proves they own the game by
  reading a word from the rulebook. It shows the prompt AUTH-04 issues
  (`component`, `page`, `line`, `word` and the id of the line-counting rule),
  takes the answer and reports it. Nothing is checked here: the answer goes to
  `onSubmit` and the server's reply comes back as `state`.

  States: `idle` (typing is local), `verifying`, `wrong` (the message and a
  short shake), `lockedOut` (the server's cooldown or lockout, as a Countdown
  that needs a ClockProvider) and `success` (the "Unlocked" banner). The
  instructions are plain text, there is no time limit on typing, and the
  outcome is announced. The component and the rule are named by the catalog
  (`unlock.component.*`, `unlock.lineRule.*`).
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Button from "../actions/Button.svelte";
  import Tag from "../display/Tag.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Heading from "../foundations/Heading.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import TextField from "../inputs/TextField.svelte";
  import Countdown from "../time/Countdown.svelte";

  interface Props {
    product: "base" | "exp1";
    /** What the server issued (05 §6.5). */
    challenge: {
      readonly component: string;
      readonly page: number;
      readonly line: number;
      readonly word: number;
      readonly lineRule: string;
    };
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
  }

  const {
    product,
    challenge,
    attemptsLeft,
    skipsRemaining,
    state: phase = "idle",
    blockedUntil,
    onSubmit,
    onNewQuestion,
  }: Props = $props();

  const uid = $props.id();
  const announcer = getAnnouncer();

  let answer = $state("");
  let last: string | undefined;

  $effect(() => {
    const was = last;
    last = phase;
    if (was === undefined || phase === was) return;
    if (phase === "lockedOut") {
      announcer.announce({ key: "unlock.challenge.lockedOut" }, { politeness: "assertive" });
    }
    if (phase === "success") announcer.announce({ key: "unlock.success.title" });
  });

  const locked = $derived(phase === "lockedOut" || phase === "success");
  const busy = $derived(phase === "verifying");
  // The catalog names each component and each line rule (unlock.* is dynamic).
  const prompt = $derived({
    key: "unlock.challenge.prompt",
    params: {
      component: { key: `unlock.component.${challenge.component}` },
      page: challenge.page,
      line: challenge.line,
      word: challenge.word,
    },
  });

  function submit(): void {
    const value = answer.trim();
    if (value === "" || locked || busy) return;
    onSubmit(value);
  }
</script>

<section class="challenge" data-state={phase} aria-labelledby="{uid}-title">
  <Heading msg={{ key: "unlock.intro.title" }} level={2} id="{uid}-title" />
  <span class="product"><Tag label={{ key: product === "base" ? "unlock.product.base" : "unlock.product.exp1" }} /></span>

  {#if phase === "success"}
    <Banner tone="success" title={{ key: "unlock.success.title" }} body={{ key: "unlock.success.body" }} />
  {:else}
    <Stack gap="300">
      <Text msg={{ key: "unlock.intro.body" }} role="body" as="p" />
      <p class="prompt">
        <Text msg={prompt} role="headline" numeric />
      </p>
      <Text msg={{ key: `unlock.lineRule.${challenge.lineRule}` }} role="callout" tone="secondary" as="p" />

      {#if phase === "lockedOut"}
        <Banner tone="warning" urgent title={{ key: "unlock.challenge.lockedOut" }} />
        {#if blockedUntil !== undefined}
          <Countdown kind="cooldown" label={{ key: "unlock.challenge.cooldown" }} deadline={blockedUntil} size="l" />
        {/if}
      {:else}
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
            error={phase === "wrong" ? { key: "unlock.answer.wrong" } : undefined}
            disabled={busy}
            autocomplete="off"
            enterkeyhint="go"
          />
          {#if attemptsLeft !== undefined}
            <Text msg={{ key: "unlock.challenge.attempts", params: { count: attemptsLeft } }} role="caption" tone="secondary" as="p" />
          {/if}
          <span class="actions">
            <Button
              label={{ key: "unlock.answer.submit" }}
              variant="primary"
              loading={busy}
              disabled={answer.trim() === ""}
              onPress={submit}
            />
            {#if onNewQuestion !== undefined}
              <Button
                label={{ key: "unlock.skip.button" }}
                variant="tertiary"
                disabled={busy || skipsRemaining === 0}
                onPress={onNewQuestion}
              />
            {/if}
          </span>
          {#if skipsRemaining !== undefined}
            <Text msg={{ key: "unlock.skip.remaining", params: { count: skipsRemaining } }} role="caption" tone="secondary" as="p" />
          {/if}
        </form>
      {/if}
    </Stack>
  {/if}
</section>

<style>
  .challenge {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    max-inline-size: 28rem;
  }

  .product {
    align-self: flex-start;
  }

  .prompt {
    margin: 0;
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .actions {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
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
