<!--
  Story harness for VoiceMessage: it owns the playback state the way the
  screen does. A button moves the position on, so no story waits for a timer.
-->
<script lang="ts">
  import { feedReadout } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyAuthors, storyPeaks } from "../storydata-feed.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import type { VoicePlayback } from "./feed.ts";
  import VoiceMessage from "./VoiceMessage.svelte";

  interface Props {
    own?: boolean;
    waveform?: boolean;
    ready?: boolean;
  }

  const { own = false, waveform = true, ready = true }: Props = $props();

  const [me, ana] = storyAuthors();
  const start = storyClockStart().add({ hours: 1 });
  const total = Temporal.Duration.from({ seconds: 42 });
  const step = Temporal.Duration.from({ seconds: 5 });

  let playback = $state<VoicePlayback>({ state: "idle", position: Temporal.Duration.from({ seconds: 0 }), rate: 1 });
  let played = $state(false);

  function advance(): void {
    if (playback.state !== "playing") return;
    const next = playback.position.add(step);
    playback = Temporal.Duration.compare(next, total) >= 0
      ? { ...playback, state: "idle", position: Temporal.Duration.from({ seconds: 0 }) }
      : { ...playback, position: next };
  }
</script>

<ClockStage start={start} scrub={false}>
  <Stack gap="300">
    <VoiceMessage
      author={own ? me! : ana!}
      {own}
      sentAt={start.subtract({ minutes: 5 })}
      duration={total}
      waveform={waveform ? storyPeaks() : null}
      {ready}
      {playback}
      {played}
      onPlay={() => {
        playback = { ...playback, state: "playing" };
        played = true;
      }}
      onPause={() => (playback = { ...playback, state: "paused" })}
      onSeek={(position) => (playback = { ...playback, position })}
      onRate={(rate) => (playback = { ...playback, rate })}
    />
    <Inline gap="200" wrap>
      <Button label={feedReadout.advance(step)} variant="secondary" onPress={advance} />
    </Inline>
    <Text msg={feedReadout.playing(playback.position)} role="footnote" tone="secondary" />
  </Stack>
</ClockStage>
