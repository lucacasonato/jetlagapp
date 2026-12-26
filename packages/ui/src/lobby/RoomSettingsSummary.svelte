<!--
  The room's settings, read only (04 §5.4): game size, units, time zone, the
  pinned map and its version, rotations and the schedule. It is a real
  description list, so each setting is read as a name and its value. It is a
  view: it draws the `room` it is given and has no controls.

  The pinned version is the one the game will use. When the map has a newer
  version, a tag says so; it never changes the pin. Game days and the hard out
  are `ZonedTime`s in the room's zone, so this needs a `ClockProvider` above
  it. `viewerTimeZone` is passed on to them.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Tag from "../display/Tag.svelte";
  import SizePill from "../game/SizePill.svelte";
  import Text from "../foundations/Text.svelte";
  import ZonedTime from "../time/ZonedTime.svelte";
  import type { RoomSettingsView } from "./room.ts";

  interface Props {
    room: RoomSettingsView;
    /** The viewer's zone, for the second line of each time. Defaults to the device's. */
    viewerTimeZone?: string | undefined;
  }

  const { room, viewerTimeZone }: Props = $props();

  const UNITS_KEYS = {
    metric: "lobby.room.units.metric",
    imperial: "lobby.room.units.imperial",
  } as const;

  const messages = getMessagesContext();
  const newer = $derived(
    room.map.latestVersion !== undefined && room.map.latestVersion > room.map.version
      ? room.map.latestVersion
      : undefined,
  );
</script>

<div role="group" aria-label={messages.resolve({ key: "lobby.room.label" })}>
  <dl class="pairs">
    <div class="pair">
      <dt><Text msg={{ key: "lobby.room.size" }} role="callout" tone="secondary" /></dt>
      <dd><SizePill size={room.size} display="long" /></dd>
    </div>
    <div class="pair">
      <dt><Text msg={{ key: "lobby.room.units" }} role="callout" tone="secondary" /></dt>
      <dd><Text msg={{ key: UNITS_KEYS[room.units] }} role="bodyStrong" /></dd>
    </div>
    <div class="pair">
      <dt><Text msg={{ key: "lobby.room.timeZone" }} role="callout" tone="secondary" /></dt>
      <dd><Text msg={{ key: "lobby.room.timeZoneValue", params: { zone: room.timeZone } }} role="bodyStrong" /></dd>
    </div>
    <div class="pair">
      <dt><Text msg={{ key: "lobby.room.map" }} role="callout" tone="secondary" /></dt>
      <dd>
        <span class="stack">
          <Text
            msg={{ key: "lobby.room.mapValue", params: { name: messages.resolve(room.map.name), version: room.map.version } }}
            role="bodyStrong"
          />
          {#if newer !== undefined}
            <Tag label={{ key: "lobby.room.mapNewer", params: { version: newer } }} icon="ui.info" tone="info" />
          {/if}
        </span>
      </dd>
    </div>
    <div class="pair">
      <dt><Text msg={{ key: "lobby.room.rotations" }} role="callout" tone="secondary" /></dt>
      <dd><Text msg={{ key: "lobby.room.rotationsValue", params: { count: room.rotations } }} role="bodyStrong" numeric /></dd>
    </div>
    {#if room.expansion !== undefined}
      <div class="pair">
        <dt><Text msg={{ key: "lobby.room.expansion" }} role="callout" tone="secondary" /></dt>
        <dd>
          <Text msg={{ key: room.expansion ? "lobby.room.expansionOn" : "lobby.room.expansionOff" }} role="bodyStrong" />
        </dd>
      </div>
    {/if}
    <div class="pair schedule">
      <dt><Text msg={{ key: "lobby.room.schedule" }} role="callout" tone="secondary" /></dt>
      <dd>
        {#if room.schedule.length === 0}
          <Text msg={{ key: "lobby.room.scheduleNone" }} role="bodyStrong" />
        {:else}
          <ol class="days">
            {#each room.schedule as day (day.index)}
              <li class="day">
                <Text msg={{ key: "lobby.room.day", params: { index: day.index } }} role="label" tone="secondary" as="span" />
                <span class="when">
                  <Text msg={{ key: "lobby.room.dayStarts" }} role="caption" tone="secondary" as="span" />
                  <ZonedTime value={day.startsAt} {viewerTimeZone} format="datetime" />
                </span>
                <span class="when">
                  <Text msg={{ key: "lobby.room.dayEnds" }} role="caption" tone="secondary" as="span" />
                  <ZonedTime value={day.endsAt} {viewerTimeZone} format="datetime" />
                </span>
              </li>
            {/each}
          </ol>
        {/if}
      </dd>
    </div>
    {#if room.hardOutAt !== undefined && room.hardOutAt !== null}
      <div class="pair">
        <dt><Text msg={{ key: "lobby.room.hardOut" }} role="callout" tone="secondary" /></dt>
        <dd><ZonedTime value={room.hardOutAt} {viewerTimeZone} format="datetime" /></dd>
      </div>
    {/if}
  </dl>
</div>

<style>
  .pairs {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
  }

  .pair {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    column-gap: var(--wp-space-400);
    row-gap: var(--wp-space-100);
  }

  dt,
  dd {
    margin: 0;
    min-inline-size: 0;
  }

  dd {
    text-align: end;
  }

  .stack {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--wp-space-100);
  }

  /* Game days are lists of times: they take the full row under the name. */
  .schedule {
    flex-direction: column;
    align-items: stretch;
  }

  .schedule dd {
    text-align: start;
  }

  .days {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* "Starts" and "Ends" in one column, the times lined up beside them. */
  .day {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: baseline;
    gap: var(--wp-space-100) var(--wp-space-300);
    padding-inline-start: var(--wp-space-300);
    border-inline-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
  }

  .day > :global(:first-child) {
    grid-column: 1 / -1;
  }

  .when {
    display: contents;
  }
</style>
