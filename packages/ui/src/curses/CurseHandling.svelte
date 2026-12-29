<!--
  What the seekers do to a cast curse (03 §2.9.7, §5.10): send the evidence
  and mark it cleared, start the stay a curse asks for, report a failure,
  declare the constraint of the next question met, log a lost game of
  hangman, add a doorway, roll for Spotty Memory, report a forced action.
  Each part shows only for a curse that has it (`handle`), and every action
  says why it is off. The server decides; an action that was sent shows as
  waiting until its event comes, and a refusal is said once.

  It draws no card: the curse card above it shows the effect, the state and
  the timers. Views only (V2-17): the screen builds `handle` and sends the
  intents.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Disclosure from "../containers/Disclosure.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import DiceRoller from "../dice/DiceRoller.svelte";
  import Banner from "../feedback/Banner.svelte";
  import Text from "../foundations/Text.svelte";
  import Select from "../inputs/Select.svelte";
  import TextField from "../inputs/TextField.svelte";
  import type { TextContent } from "../msg.ts";
  import Countdown from "../time/Countdown.svelte";
  import EvidenceCapture from "./EvidenceCapture.svelte";
  import type { EvidenceItem, EvidenceSource } from "./evidence.ts";
  import { categoryKey, type Handle, type HandlingStatus, needsMedia } from "./handling.ts";

  interface Props {
    handle: Handle;
    /** The files of the clear, on their way or sent. */
    evidence?: readonly EvidenceItem[];
    caption?: string;
    offline?: boolean;
    status?: HandlingStatus;
    /** Every category a Spotty Memory face can disable, for the mapping. */
    categories?: readonly string[];
    onRequest: (source: EvidenceSource) => void;
    onRemove?: ((id: string) => void) | undefined;
    onRetry?: ((id: string) => void) | undefined;
    onClaim: () => void;
    onDwell: () => void;
    onSatisfy: () => void;
    onWatch: () => void;
    onHangmanLost: () => void;
    onDoorway: (name: string) => void;
    onForced: () => void;
    onMapping: (categories: readonly string[]) => void;
    /** `undefined`: the app rolls. */
    onRoll: (face?: number) => void;
  }

  let {
    handle,
    evidence = [],
    caption = $bindable(""),
    offline = false,
    status = { pending: [], refused: undefined },
    categories = [],
    onRequest,
    onRemove,
    onRetry,
    onClaim,
    onDwell,
    onSatisfy,
    onWatch,
    onHangmanLost,
    onDoorway,
    onForced,
    onMapping,
    onRoll,
  }: Props = $props();

  const messages = getMessagesContext();
  const gate = $derived(handle.gate);
  const spotty = $derived(handle.spotty);
  const constraint = $derived(handle.constraint);
  const claimed = $derived(gate?.status === "claimed");
  const sends = (type: string) => status.pending.includes(type);
  const waiting = (types: readonly string[]) => types.some(sends);

  const mediaNeeded = $derived(gate !== undefined && needsMedia(gate.evidence));
  const uploading = $derived(
    evidence.some((item) => item.upload !== "submitted"),
  );
  const claimReason = $derived.by<TextContent | undefined>(() => {
    if (gate === undefined) return undefined;
    if (gate.blocked !== undefined) return gate.blocked;
    if (mediaNeeded && evidence.length === 0) {
      return { key: "game.curse.blocked.evidence" };
    }
    if (uploading) return { key: "game.curse.blocked.upload" };
    return undefined;
  });
  const constraintMedia = $derived(
    handle.constraint !== undefined && needsMedia(handle.constraint.evidence),
  );
  const constraintReason = $derived.by<TextContent | undefined>(() => {
    if (constraintMedia && evidence.length === 0) {
      return { key: "game.curse.blocked.evidence" };
    }
    return uploading ? { key: "game.curse.blocked.upload" } : undefined;
  });

  let doorway = $state("");
  let edited = $state<readonly string[] | undefined>(undefined);
  const mapping = $derived(edited ?? handle.spotty?.mapping ?? []);
  const options = $derived(
    categories.map((category) => ({
      value: category,
      label: { key: categoryKey(category) },
    })),
  );
  const mappingValid = $derived(
    new Set(mapping).size === mapping.length && mapping.length === (handle.spotty?.faces ?? 0),
  );
  function change(index: number, value: string): void {
    const next = [...mapping];
    next[index] = value;
    edited = next;
  }
</script>

<section class="handling" aria-label={messages.resolve({ key: "game.curse.handling" })} data-testid="curse-handling">
  {#if status.refused !== undefined}
    <Banner tone="danger" title={{ key: "game.curse.refused.title" }} body={status.refused} />
  {/if}

  {#if handle.hangman !== undefined}
    <div class="part" data-part="hangman">
      <Text
        msg={{ key: "game.curse.hangman.losses", params: { done: handle.hangman.losses, total: handle.hangman.limit } }}
        role="callout"
        numeric
      />
      {#if handle.hangman.finalWait !== undefined}
        <Text msg={{ key: "game.curse.hangman.finalWait" }} role="callout" tone="secondary" />
        <Countdown
          kind="curse"
          label={handle.hangman.finalWait.label}
          deadline={handle.hangman.finalWait.deadline}
          startedAt={handle.hangman.finalWait.startedAt}
          remainingAtPause={handle.hangman.finalWait.remainingAtPause}
          pausedAt={handle.hangman.finalWait.pausedAt}
          pausedReason={handle.hangman.finalWait.pausedReason}
          size="s"
          showLabel
          showBasis={false}
        />
      {:else if !claimed}
        <Button
          label={{ key: "game.curse.hangman.lost" }}
          variant="secondary"
          fullWidth
          disabled={sends("LogHangmanResult") || (gate?.cooldown !== undefined)}
          disabledReason={gate?.cooldown !== undefined ? { key: "game.curse.blocked.cooldown" } : undefined}
          onPress={onHangmanLost}
        />
      {/if}
    </div>
  {/if}

  {#if spotty !== undefined}
    <div class="part" data-part="spotty">
      <Text
        msg={spotty.disabled === null
        ? { key: "game.curse.spotty.none" }
        : { key: "game.curse.spotty.disabled", params: { category: messages.resolve({ key: categoryKey(spotty.disabled) }) } }}
        role="bodyStrong"
      />
      {#if spotty.owed > 0}
        <Text msg={{ key: "game.curse.spotty.owed", params: { count: spotty.owed } }} role="callout" tone="secondary" />
        <DiceRoller
          label={{ key: "game.curse.spotty.roll" }}
          result={null}
          rolling={sends("RollSpottyCategory")}
          onRoll={() => onRoll()}
          onEnter={(face) => onRoll(face)}
        />
      {/if}
      {#if spotty.editable && categories.length > 0}
        <Disclosure title={{ key: "game.curse.spotty.mapping" }} level={4}>
          <div class="mapping">
            {#each mapping as category, index (index)}
              <Select
                label={{ key: "game.curse.spotty.face", params: { face: index + 1 } }}
                {options}
                value={category}
                onChange={(value) => change(index, value)}
              />
            {/each}
            <Button
              label={{ key: "game.curse.spotty.save" }}
              variant="secondary"
              disabled={!mappingValid || sends("SetSpottyMapping")}
              disabledReason={mappingValid ? undefined : { key: "game.curse.spotty.invalid" }}
              onPress={() => onMapping(mapping)}
            />
          </div>
        </Disclosure>
      {/if}
    </div>
  {/if}

  {#if handle.doorways !== undefined}
    <div class="part" data-part="doorways">
      <TextField label={{ key: "game.curse.doorway.name" }} bind:value={doorway} maxlength={60} />
      <Button
        label={{ key: "game.curse.doorway.add" }}
        variant="secondary"
        fullWidth
        disabled={doorway.trim() === "" || sends("StartCurseCooldown")}
        disabledReason={doorway.trim() === "" ? { key: "game.curse.doorway.empty" } : undefined}
        onPress={() => {
          onDoorway(doorway);
          doorway = "";
        }}
      />
    </div>
  {/if}

  {#if constraint !== undefined}
    <div class="part" data-part="constraint">
      <Text msg={constraint.text} role="body" />
      {#if constraint.satisfied}
        <Text msg={{ key: "game.curse.constraint.done" }} role="callout" tone="secondary" />
      {:else}
        {#if constraintMedia}
          <EvidenceCapture
            items={evidence}
            sources={["camera", "library"]}
            bind:caption
            {offline}
            {onRequest}
            {onRemove}
            {onRetry}
          />
        {/if}
        <Button
          label={{ key: "game.curse.constraint.declare" }}
          size="lg"
          fullWidth
          disabled={constraintReason !== undefined || sends("SatisfyCurseConstraint")}
          disabledReason={constraintReason}
          onPress={onSatisfy}
        />
      {/if}
    </div>
  {/if}

  {#if handle.forced !== undefined && !handle.forced.done}
    <div class="part" data-part="forced">
      <Text msg={handle.forced.text} role="body" />
      <Button
        label={{ key: "game.curse.forced.done" }}
        size="lg"
        fullWidth
        disabled={sends("CompleteForcedAction")}
        onPress={onForced}
      />
    </div>
  {/if}

  {#if gate !== undefined && !claimed && handle.hangman?.finalWait === undefined}
    <div class="part" data-part="gate">
      {#if gate.dwell !== undefined && !gate.dwell.met}
        {#if gate.dwell.started && gate.dwell.timer !== undefined}
          <Countdown
            kind="curse"
            label={gate.dwell.timer.label}
            deadline={gate.dwell.timer.deadline}
            startedAt={gate.dwell.timer.startedAt}
            remainingAtPause={gate.dwell.timer.remainingAtPause}
            pausedAt={gate.dwell.timer.pausedAt}
            pausedReason={gate.dwell.timer.pausedReason}
            size="s"
            showLabel
            showBasis={false}
          />
        {:else}
          <Button
            label={{ key: "game.curse.dwell.start" }}
            variant="secondary"
            fullWidth
            disabled={sends("StartCurseDwell")}
            onPress={onDwell}
          />
        {/if}
      {/if}
      {#if mediaNeeded}
        <EvidenceCapture
          items={evidence}
          sources={gate.evidence.includes("video") ? ["camera", "video", "library"] : ["camera", "library"]}
          bind:caption
          {offline}
          {onRequest}
          {onRemove}
          {onRetry}
        />
      {:else if gate.evidence.includes("text")}
        <TextField label={{ key: "game.evidence.caption" }} bind:value={caption} maxlength={200} />
      {/if}
      <Button
        label={{ key: "game.curse.claim" }}
        size="lg"
        fullWidth
        disabled={claimReason !== undefined || waiting(["ClaimCurseClear"])}
        disabledReason={claimReason}
        onPress={onClaim}
      />
    </div>
  {:else if claimed}
    <div class="part" data-part="claimed">
      <Text msg={{ key: "game.curse.claimed" }} role="body" />
    </div>
  {/if}

  {#if handle.watch !== undefined}
    <div class="part" data-part="watch">
      <Text
        msg={{ key: "game.curse.watch.text", params: { label: messages.resolve(handle.watch.text), award: handle.watch.award } }}
        role="callout"
        tone="secondary"
      />
      <Button
        label={{ key: "game.curse.watch.report" }}
        variant="destructive"
        confirm="hold"
        fullWidth
        disabled={sends("ReportWatchFailure")}
        onPress={onWatch}
      />
    </div>
  {/if}

  {#if status.pending.length > 0}
    <Text msg={{ key: "game.curse.notDelivered" }} role="callout" tone="secondary" />
  {/if}
</section>

<style>
  .handling {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .part {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .mapping {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding-block: var(--wp-space-200);
  }
</style>
