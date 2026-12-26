<!--
  The hiding period on a live card: the hider sees how long is left to hide,
  a seeker how long until the hider's team is out of the hiding period. The
  Move window reads the same way: the hider has time left to move, a seeker
  is frozen for as long. It
  counts down on the server's clock, and stands still while the game clock is
  stopped. A view: the deadline comes in as a prop.
-->
<script lang="ts">
  import {
    formatCountdown,
    getMessagesContext,
    requireClockContext,
    Text,
  } from "@jetlag/ui";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    /** The hiding period (default), the planning break before the next run (`next`, the same for both sides) or a Move window. */
    kind?: "hide" | "next" | "move";
    deadline: Temporal.Instant;
    /** Set while the game clock is stopped: what is left. */
    remainingAtPause?: Temporal.Duration | undefined;
  }

  const { role, kind = "hide", deadline, remainingAtPause }: Props = $props();

  const KEYS = {
    hide: { hider: "games.home.live.hideLeft", other: "games.home.live.released" },
    next: { hider: "games.home.live.nextRun", other: "games.home.live.nextRun" },
    move: { hider: "games.home.live.moveLeft", other: "games.home.live.frozenFor" },
  } as const;

  const clock = requireClockContext();
  const messages = getMessagesContext();

  const none = Temporal.Duration.from({ seconds: 0 });
  const left = $derived.by(() => {
    const value = remainingAtPause ?? deadline.since(clock.now());
    return Temporal.Duration.compare(value, none) < 0 ? none : value;
  });
  const time = $derived(formatCountdown(messages.locale, left));
</script>

<span data-testid={kind === "move" ? "live-move" : "live-hiding"}>
  <Text
    msg={{
      key: KEYS[kind][role === "hider" ? "hider" : "other"],
      params: { time },
    }}
    role="bodyStrong"
    numeric
  />
</span>
