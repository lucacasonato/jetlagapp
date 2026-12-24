<!--
  The clock for the time components (04 §5.1): a local `Clock` plus the server
  offset (a `Temporal.Duration`, from the client's clock sync). Components read
  server time from it and re-render once per whole second of server time.
  Nothing here reads a host clock itself: tests and the gallery pass a
  `FakeClock`, and `refresh()` moves a fake clock's readers along.

  While the page is hidden the ticks stop; they restart, and the time is read
  again, when it shows. `online` only changes what components draw (an offline
  mark): the deadlines themselves do not move (R9).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { type Clock, systemClock, toTimerDelay, ZERO } from "@jetlag/time";
  import {
    serverNow,
    setClockContext,
    untilNextSecond,
  } from "../context/clock.ts";

  interface Props {
    clock?: Clock | undefined;
    /** Server time minus local time. */
    offset?: Temporal.Duration | undefined;
    online?: boolean;
    /** `manual` never schedules a tick: the gallery and tests call `refresh()`. */
    ticking?: "auto" | "manual";
    children: Snippet;
  }

  const {
    clock = systemClock,
    offset = ZERO,
    online = true,
    ticking = "auto",
    children,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  let current = $state(serverNow(clock, offset));

  function refresh(): void {
    current = serverNow(clock, offset);
  }

  setClockContext({
    now: () => current,
    offset: () => offset,
    online: () => online,
    refresh,
  });

  // A new clock or offset is read at once.
  $effect(() => {
    void clock;
    void offset;
    refresh();
  });

  $effect(() => {
    if (ticking === "manual") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(() => {
        refresh();
        schedule();
      }, toTimerDelay(untilNextSecond(serverNow(clock, offset))));
    };
    const onVisibility = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") {
        refresh();
        schedule();
      }
    };
    if (document.visibilityState === "visible") schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  });
</script>

{@render children()}
