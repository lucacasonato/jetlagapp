<!--
  A voice message in the feed (04 §5.6, 03 §6.2): a play or pause button, the
  waveform with a playhead, the time, and the speed (1×, 1.5×, 2×). The
  playback state belongs to the caller: this draws `playback` and reports the
  presses, so playback can continue while the feed scrolls and the audio
  engine can be the web's or the shell's.

  The waveform is decoration, drawn from the 100 peaks of the media worker
  (SRV-07b). Flat bars show until the file is processed. The scrubber is a
  slider laid over the waveform: it has a name and a value text ("0:12 of
  0:42"), takes the arrow keys and drags. The unplayed dot is the quiet
  "not heard yet" sign, and the sender sees who has played it.
-->
<script lang="ts">
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatCount } from "../format/formatters.ts";
  import type { UserText } from "../msg.ts";
  import type { UploadInfo, VoicePlayback } from "./feed.ts";
  import type { MessageFrameProps } from "./frame.ts";
  import MessageBubble from "./MessageBubble.svelte";
  import UploadProgress from "./UploadProgress.svelte";
  import { barHeights, nextRate, playedBars, positionAt, progress } from "./waveform.ts";

  interface Props extends MessageFrameProps {
    duration: Temporal.Duration;
    /** About 100 peaks from 0 to 255, or `null` until the file is processed. */
    waveform: readonly number[] | null;
    /** The file can be played: it is the viewer's own or the worker's. */
    playable?: boolean;
    /** The worker is done with the file. */
    ready?: boolean;
    playback?: VoicePlayback | undefined;
    /** The viewer has played it. */
    played?: boolean;
    /** The sender's view: who has played it. */
    playedBy?: readonly UserText[] | undefined;
    upload?: UploadInfo | undefined;
    onPlay?: (() => void) | undefined;
    onPause?: (() => void) | undefined;
    onSeek?: ((position: Temporal.Duration) => void) | undefined;
    onRate?: ((rate: 1 | 1.5 | 2) => void) | undefined;
    onRetryUpload?: (() => void) | undefined;
  }

  const {
    duration,
    waveform,
    playable = true,
    ready = true,
    playback = { state: "idle", position: Temporal.Duration.from({ seconds: 0 }), rate: 1 },
    played = false,
    playedBy,
    upload,
    onPlay,
    onPause,
    onSeek,
    onRate,
    onRetryUpload,
    ...frame
  }: Props = $props();

  const messages = getMessagesContext();
  const BARS = 48;

  const bars = $derived(barHeights(waveform, BARS));
  const passed = $derived(playedBars(playback.position, duration, BARS));
  const playing = $derived(playback.state === "playing");
  const total = $derived(Math.round(duration.total("milliseconds")));
  const at = $derived(Math.round(playback.position.total("milliseconds")));
  const pending = $derived(upload ?? (ready ? undefined : ({ state: "processing" } as const)));
  const blocked = $derived(!playable);
  const clock = $derived(
    playback.state === "idle"
      ? { key: "feed.voice.length", params: { duration } }
      : { key: "feed.voice.clock", params: { position: playback.position, total: duration } },
  );
  const names = $derived(
    playedBy === undefined || playedBy.length === 0
      ? undefined
      : new Intl.ListFormat(messages.locale, { style: "short", type: "conjunction" }).format(
        playedBy.map((name) => messages.resolve(name)),
      ),
  );
  const rateText = $derived(formatCount(messages.formatContext, playback.rate));
  const fraction = $derived(progress(playback.position, duration));

  function scrub(event: Event): void {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    onSeek?.(positionAt(total === 0 ? 0 : value / total, duration));
  }
</script>

<MessageBubble {...frame}>
  <div class="voice" data-state={playback.state} data-played={played || undefined}>
    <div class="line">
      <span class="play">
      <IconButton
        icon={playing ? "time.pause" : "feed.play"}
        variant="filled"
        label={{
          key: playing ? "feed.voice.pause" : "feed.voice.play",
          params: { duration },
        }}
        disabled={blocked || (playing ? onPause === undefined : onPlay === undefined)}
        onPress={() => (playing ? onPause?.() : onPlay?.())}
      />
      </span>
      <div class="wave" dir="ltr">
        <span class="bars" aria-hidden="true">
          {#each bars as height, i (i)}
            <span class="bar" data-passed={i < passed || undefined} style:--h={height}></span>
          {/each}
        </span>
        {#if onSeek !== undefined && !blocked}
          <input
            class="scrub"
            type="range"
            min="0"
            max={total}
            step="1000"
            value={at}
            aria-label={messages.resolve({ key: "feed.voice.position" })}
            aria-valuetext={messages.resolve({
              key: "feed.voice.positionText",
              params: { position: playback.position, total: duration },
            })}
            oninput={scrub}
          />
        {/if}
        <span class="playhead" aria-hidden="true" style:--at={fraction}></span>
      </div>
      <div class="side">
        <Text msg={clock} role="caption" tone="inherit" numeric />
        {#if !played && frame.own !== true && ready}
          <span class="dot" role="img" aria-label={messages.resolve({ key: "feed.voice.unplayed" })}></span>
        {/if}
        {#if onRate !== undefined && ready}
          <Pressable
            label={{ key: "feed.voice.rate", params: { rate: rateText } }}
            radius="pill"
            onPress={() => onRate(nextRate(playback.rate))}
          >
            <span class="rate"><Text msg={{ key: "feed.voice.rateShort", params: { rate: rateText } }} role="label" tone="inherit" numeric /></span>
          </Pressable>
        {/if}
      </div>
    </div>
    {#if pending !== undefined && pending.state !== "ready"}
      <UploadProgress upload={pending} variant="bar" onRetry={onRetryUpload} />
    {/if}
    {#if names !== undefined}
      <Text msg={{ key: "feed.voice.playedBy", params: { names } }} role="caption" tone="inherit" />
    {/if}
  </div>
</MessageBubble>

<style>
  .voice {
    display: grid;
    gap: var(--wp-space-100);
    inline-size: min(20rem, 70vw);
  }

  .voice[data-played] {
    opacity: 0.85;
  }

  /* Play on the left; the waveform with the time and speed under it. */
  .line {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: var(--wp-space-200);
    align-items: center;
  }

  .play {
    display: inline-flex;
    grid-row: 1 / span 2;
  }

  .wave {
    position: relative;
    grid-column: 2;
    min-inline-size: 0;
    block-size: var(--wp-size-icon-lg);
  }

  .bars {
    display: flex;
    gap: 1px;
    align-items: center;
    block-size: 100%;
  }

  .bar {
    flex: 1;
    block-size: calc(var(--h) * 100%);
    min-inline-size: 1px;
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, currentColor 35%, transparent);
  }

  .bar[data-passed] {
    background: currentColor;
  }

  .playhead {
    position: absolute;
    inset-block: var(--wp-space-100);
    inset-inline-start: calc(var(--at) * 100%);
    inline-size: var(--wp-space-050);
    margin-inline-start: calc(var(--wp-space-050) / -2);
    border-radius: var(--wp-radius-pill);
    background: currentColor;
    pointer-events: none;
    opacity: 0;
  }

  .voice:not([data-state="idle"]) .playhead {
    opacity: 1;
  }

  .scrub {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .wave:has(.scrub:focus-visible) {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    border-radius: var(--wp-radius-sm);
  }

  .side {
    display: flex;
    grid-column: 2;
    gap: var(--wp-space-100);
    align-items: center;
    min-block-size: var(--wp-size-icon-md);
  }

  .side > :global(.pressable) {
    margin-inline-start: auto;
  }

  .rate {
    display: inline-flex;
    padding: var(--wp-space-050) var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, currentColor 14%, transparent);
  }

  .dot {
    inline-size: var(--wp-space-200);
    block-size: var(--wp-space-200);
    flex: none;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent);
  }
</style>
