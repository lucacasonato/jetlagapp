<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureEpochZoned } from "@jetlag/fixtures";
  import Stack from "../foundations/Stack.svelte";
  import Counted from "../harness/Counted.svelte";
  import { userText } from "../msg.ts";
  import { storyClockStart, storyPlayers } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import RoomCard from "./RoomCard.svelte";
  import type { RoomCardRunClock, RoomCardView } from "./room.ts";

  const { Story } = defineMeta({
    title: "Lobby/RoomCard",
    component: RoomCard,
    parameters: { status: "beta" },
  });

  const none = () => {};

  // Made-up rooms. Room names are user text.
  const room = (name: string, size: RoomCardView["size"], more: Partial<RoomCardView> = {}): RoomCardView => ({
    name: userText(name),
    size,
    playerCount: 6,
    players: storyPlayers(6),
    ...more,
  });

  const running = (): RoomCardRunClock => ({
    state: "running",
    elapsed: Temporal.Duration.from({ minutes: 52 }),
    runningSince: storyClockStart(),
    bonuses: { inHand: Temporal.Duration.from({ minutes: 12 }) },
  });
</script>

<!-- A press opens the room, with the mouse or the keyboard. -->
<Story name="Interactive">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Counted>
        {#snippet children(press)}
          <RoomCard
            variant="live"
            room={room("Rooftop Run", "medium")}
            role="seeker"
            runClock={running()}
            badges={{ pendingQuestion: true, curses: 2 }}
            onPress={press}
          />
        {/snippet}
      </Counted>
    </ClockStage>
  {/snippet}
</Story>

<!-- Live as the hider, as a seeker, paused, and as a spectator (no run clock). The hider sees the time bonuses; the seeker does not. The visual baseline. -->
<Story name="Live">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Stack gap="400" align="start">
        <RoomCard variant="live" room={room("Rooftop Run", "medium")} role="hider" runClock={running()} badges={{ curses: 1 }} onPress={none} />
        <RoomCard variant="live" room={room("Night Owls", "large")} role="seeker" runClock={running()} badges={{ pendingQuestion: true }} onPress={none} />
        <RoomCard
          variant="live"
          paused
          room={room("Tram Tour", "small")}
          role="hider"
          runClock={{ state: "paused", elapsed: Temporal.Duration.from({ minutes: 52 }), pauseReason: "move" }}
          onPress={none}
        />
        <RoomCard variant="live" room={room("Rooftop Run", "medium")} role="spectator" runClock={running()} onPress={none} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- Upcoming (the start in the room's zone, the viewer in Tokyo) and past (with the winner). -->
<Story name="UpcomingAndPast">
  {#snippet template()}
    {@const day = fixtureEpochZoned()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Stack gap="400" align="start">
        <RoomCard variant="upcoming" room={room("Saturday Game", "large", { startsAt: day.add({ days: 3 }) })} viewerTimeZone="Asia/Tokyo" onPress={none} />
        <RoomCard
          variant="past"
          room={room("Last Weekend", "medium", { endedAt: day.subtract({ days: 6 }) })}
          role="hider"
          winner={{ team: userText("Foxes"), time: Temporal.Duration.from({ hours: 1, minutes: 24 }) }}
          viewerTimeZone="Asia/Tokyo"
          onPress={none}
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- A very long room name wraps and stays inside the card. -->
<Story name="LongName">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <RoomCard
        variant="upcoming"
        room={room("The Very Long Named Room of Determined Seekers and Hiders from Everywhere", "small", { startsAt: fixtureEpochZoned() })}
        onPress={none}
      />
    </ClockStage>
  {/snippet}
</Story>
