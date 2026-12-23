<!--
  Story harness: what a game context changes. The same messages, formatted
  for a game with its own unit system and time zone. The rules value (a
  radar radius) takes the paired value for the unit system and is never
  converted; the computed distance is converted.
-->
<script lang="ts">
  import { distanceAway, radarWithin, startsAt } from "@jetlag/fixtures/messages";
  import type { UnitSystem } from "@jetlag/rules";
  import type { TimeZoneId } from "@jetlag/time";
  import Heading from "../foundations/Heading.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Surface from "../foundations/Surface.svelte";
  import Text from "../foundations/Text.svelte";
  import GameContextProvider from "./GameContextProvider.svelte";
  import UiMessagesProvider from "./UiMessagesProvider.svelte";
  import { userText } from "../msg.ts";

  interface Props {
    units: UnitSystem;
    timeZone: TimeZoneId;
  }

  const { units, timeZone }: Props = $props();

  const start = Temporal.Instant.from("2026-06-13T07:00:00Z");
  const radius = {
    imperial: { unit: "mi", value: 0.25 },
    metric: { unit: "m", value: 500 },
  } as const;
</script>

<GameContextProvider
  {units}
  {timeZone}
  size="M"
  expansion={false}
  mapVersion="v1"
  viewerRole="seeker"
>
  <UiMessagesProvider>
    <Surface level={1} padding="300">
      <Stack gap="200">
        <Heading level={4} msg={userText(`${units} · ${timeZone}`)} />
        <Text msg={radarWithin(radius)} as="div" />
        <Text msg={distanceAway(3200)} as="div" />
        <Text msg={startsAt(start)} as="div" />
      </Stack>
    </Surface>
  </UiMessagesProvider>
</GameContextProvider>
