<!--
  Notifications (03 §2.5, P4; §7.4): the master switch, the categories, quiet
  hours, hiding details on the lock screen and a test notification. The
  categories of a game (questions, deadlines, turns, curses, pauses) have no
  switch: they say "Required during games". A view: props in, callbacks out.
-->
<script lang="ts" module>
  /** `HH:MM`, the way the settings store a time. */
  function clock(time: Temporal.PlainTime): string {
    return time.toString({ smallestUnit: "minute" });
  }
</script>

<script lang="ts">
  import type {
    NotificationSettings,
    OptionalCategory,
    RequiredCategory,
  } from "@jetlag/api";
  import { Banner, Button, DateTimePicker, Switch, Text } from "@jetlag/ui";
  import { ref } from "#lib/screens.ts";
  import SettingsPage from "./SettingsPage.svelte";
  import type { NotificationPermission, TestLine } from "./notifications.ts";

  interface Props {
    settings: NotificationSettings;
    /** What the system says about notifications for this device. */
    permission: NotificationPermission;
    /** The IANA zone the quiet hours are read in. */
    timeZone: string;
    saveFailed?: boolean;
    testing?: boolean;
    test?: TestLine | undefined;
    onMaster: (on: boolean) => void;
    onCategory: (category: OptionalCategory, on: boolean) => void;
    onQuiet: (
      change: { enabled?: boolean; from?: string; to?: string },
    ) => void;
    onHideDetails: (on: boolean) => void;
    onTest: () => void;
    /** Opens the permission primer: it asks, or says where the system settings are. */
    onPermission: () => void;
    onDismissError: () => void;
  }

  const {
    settings,
    permission,
    timeZone,
    saveFailed = false,
    testing = false,
    test,
    onMaster,
    onCategory,
    onQuiet,
    onHideDetails,
    onTest,
    onPermission,
    onDismissError,
  }: Props = $props();

  const REQUIRED = [
    { id: "turn", label: ref("profile.notifications.required.turn") },
    { id: "questions", label: ref("profile.notifications.required.questions") },
    { id: "deadlines", label: ref("profile.notifications.required.deadlines") },
    { id: "curses", label: ref("profile.notifications.required.curses") },
    { id: "pause", label: ref("profile.notifications.required.pause") },
  ] as const satisfies readonly { id: RequiredCategory; label: unknown }[];

  const OPTIONAL = [
    {
      id: "game_events",
      label: ref("profile.notifications.optional.gameEvents.label"),
      help: ref("profile.notifications.optional.gameEvents.help"),
    },
    {
      id: "chat",
      label: ref("profile.notifications.optional.chat.label"),
      help: ref("profile.notifications.optional.chat.help"),
    },
    {
      id: "reactions",
      label: ref("profile.notifications.optional.reactions.label"),
      help: ref("profile.notifications.optional.reactions.help"),
    },
    {
      id: "tracker",
      label: ref("profile.notifications.optional.tracker.label"),
      help: ref("profile.notifications.optional.tracker.help"),
    },
    {
      id: "lobby",
      label: ref("profile.notifications.optional.lobby.label"),
      help: ref("profile.notifications.optional.lobby.help"),
    },
    {
      id: "system",
      label: ref("profile.notifications.optional.system.label"),
      help: ref("profile.notifications.optional.system.help"),
    },
  ] as const satisfies readonly {
    id: OptionalCategory;
    label: unknown;
    help: unknown;
  }[];

  const quiet = $derived(settings.quietHours);
  const testText = $derived(
    test === undefined
      ? undefined
      : test.kind === "failed"
      ? ref("profile.notifications.test.failed")
      : test.devices === 0
      ? ref("profile.notifications.test.none")
      : ref("profile.notifications.test.sent", { count: test.devices }),
  );
</script>

<SettingsPage name="profile-notifications" title={{ key: "profile.notifications.title" }}>
  {#if saveFailed}
    <Banner tone="danger" title={ref("profile.notifications.saveFailed")} dismissible onDismiss={onDismissError} />
  {/if}

  {#if permission === "denied"}
    <div data-testid="notifications-permission" data-state="denied">
      <Banner
        tone="warning"
        title={ref("profile.notifications.permission.deniedTitle")}
        body={ref("profile.notifications.permission.deniedBody")}
        actions={[{ label: ref("profile.notifications.permission.fix"), onPress: onPermission }]}
      />
    </div>
  {:else if permission === "notAsked"}
    <div data-testid="notifications-permission" data-state="notAsked">
      <Banner
        tone="info"
        title={ref("profile.notifications.permission.offTitle")}
        body={ref("profile.notifications.permission.offBody")}
        actions={[{ label: ref("profile.notifications.permission.turnOn"), onPress: onPermission }]}
      />
    </div>
  {/if}

  <section class="group" data-testid="notifications-master">
    <Switch
      label={ref("profile.notifications.master.label")}
      description={ref("profile.notifications.master.help")}
      checked={settings.master}
      onChange={onMaster}
    />
  </section>

  <section class="group" data-testid="notifications-required">
    <div class="head"><Text msg={ref("profile.notifications.required.heading")} role="footnote" tone="secondary" /></div>
    {#each REQUIRED as category (category.id)}
      <div data-testid={`notifications-required-${category.id}`}>
        <Switch
          label={category.label}
          description={ref("profile.notifications.required.state")}
          checked={true}
          disabled
        />
      </div>
    {/each}
    <p class="hint"><Text msg={ref("profile.notifications.required.hint")} role="footnote" tone="secondary" /></p>
  </section>

  <section class="group" data-testid="notifications-optional">
    <div class="head"><Text msg={ref("profile.notifications.optional.heading")} role="footnote" tone="secondary" /></div>
    {#each OPTIONAL as category (category.id)}
      <div data-testid={`notifications-category-${category.id}`}>
        <Switch
          label={category.label}
          description={category.help}
          checked={settings.master && settings.categories[category.id]}
          disabled={!settings.master}
          onChange={(on) => onCategory(category.id, on)}
        />
      </div>
    {/each}
  </section>

  <section class="group" data-testid="notifications-quiet">
    <Switch
      label={ref("profile.notifications.quiet.label")}
      description={ref("profile.notifications.quiet.help")}
      checked={quiet.enabled}
      onChange={(on) => onQuiet({ enabled: on })}
    />
    {#if quiet.enabled}
      <div class="times">
        <div data-testid="notifications-quiet-from">
          <DateTimePicker
            mode="time"
            label={ref("profile.notifications.quiet.from")}
            value={Temporal.PlainTime.from(quiet.from)}
            onChange={(value) => onQuiet({ from: clock(value) })}
          />
        </div>
        <div data-testid="notifications-quiet-to">
          <DateTimePicker
            mode="time"
            label={ref("profile.notifications.quiet.to")}
            value={Temporal.PlainTime.from(quiet.to)}
            onChange={(value) => onQuiet({ to: clock(value) })}
          />
        </div>
      </div>
      <p class="hint"><Text msg={ref("profile.notifications.quiet.zone", { zone: timeZone })} role="footnote" tone="secondary" /></p>
    {/if}
  </section>

  <section class="group" data-testid="notifications-details">
    <Switch
      label={ref("profile.notifications.details.label")}
      description={ref("profile.notifications.details.help")}
      checked={settings.hideDetails}
      onChange={onHideDetails}
    />
  </section>

  <section class="group test" data-testid="notifications-test">
    <Button
      label={ref("profile.notifications.test.action")}
      variant="secondary"
      loading={testing}
      onPress={onTest}
    />
    {#if testText !== undefined}
      <p class="hint result" data-testid="notifications-test-result">
        <Text msg={testText} role="footnote" tone="secondary" />
      </p>
    {/if}
  </section>
</SettingsPage>

<style>
  .group {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .head {
    display: flex;
    align-items: flex-end;
    min-block-size: 2rem;
    padding: 0 var(--wp-space-400) var(--wp-space-100);
  }

  .hint {
    margin: 0;
    padding: var(--wp-space-100) var(--wp-space-400) 0;
  }

  .times {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--wp-space-300);
    padding: var(--wp-space-200) var(--wp-space-400) 0;
  }

  .test {
    align-items: flex-start;
    padding-inline: var(--wp-space-400);
  }

  .result {
    padding-inline: 0;
  }
</style>
