<!--
  Story harness: every formatter, bound to the current locale, units and time
  zone. A formatter's output is a message parameter, so each value is shown
  through a message and not as a bare string.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Grid from "../foundations/Grid.svelte";
  import Text from "../foundations/Text.svelte";
  import { getFormatters } from "./context.ts";

  const format = getFormatters();

  const instant = Temporal.Instant.from("2026-06-13T07:00:00Z");
  const zoned = Temporal.ZonedDateTime.from("2026-12-23T09:00:00+01:00[Europe/Zurich]");
  const duration = Temporal.Duration.from("PT1H4M12S");

  const rows = $derived([
    format.duration(duration, { style: "long" }),
    format.duration(duration, { style: "digital" }),
    format.duration(Temporal.Duration.from("PT4M30S"), {
      style: "narrow",
      largestUnit: "minute",
    }),
    format.instant(instant, { dateStyle: "medium", timeStyle: "short" }),
    format.instant(instant, { timeStyle: "short", zone: "device" }),
    format.zoned(zoned, { dateStyle: "full", timeStyle: "short" }),
    format.distance(3200),
    format.distance(
      { imperial: { unit: "mi", value: 0.25 }, metric: { unit: "m", value: 500 } },
    ),
    format.relativeTime(instant.add({ minutes: 5 }), instant),
    format.relativeTime(instant.subtract({ hours: 2 }), instant),
    format.count(1234567),
    format.bytes(2_500_000),
  ]);
</script>

<Grid columns={1} gap="100">
  {#each rows as row, index (index)}
    <Text msg={value(row)} role="callout" numeric as="div" />
  {/each}
</Grid>
