<!--
  Story harness for the Announcer: two buttons that post announcements. The
  first posts a threshold message once (a second press does nothing), the
  second posts an assertive message every time.
-->
<script lang="ts">
  import {
    deadlineAnnouncement,
    fixtureMessages,
  } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { getAnnouncer } from "./announcer.ts";

  const announcer = getAnnouncer();
  const twoMinutes = Temporal.Duration.from("PT2M");
</script>

<Inline gap="300">
  <span class="face" data-testid="once">
    <Pressable
      radius="md"
      onPress={() =>
        announcer.announce(deadlineAnnouncement(twoMinutes), {
          once: "deadline-120",
        })}
    >
      <span class="inner">
        <Text msg={fixtureMessages.action.ask} tone="inherit" role="button" />
      </span>
    </Pressable>
  </span>
  <span class="face" data-testid="assertive">
    <Pressable
      radius="md"
      onPress={() =>
        announcer.announce(fixtureMessages.announce.overdue, {
          politeness: "assertive",
        })}
    >
      <span class="inner">
        <Text msg={fixtureMessages.action.share} tone="inherit" role="button" />
      </span>
    </Pressable>
  </span>
</Inline>

<style>
  .face {
    display: contents;
    --wp-pressable-bg: var(--wp-accent-container);
    --wp-pressable-fg: var(--wp-on-accent-container);
  }

  .inner {
    padding-inline: var(--wp-space-400);
  }
</style>
