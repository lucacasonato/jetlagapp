<!--
  The settings of a room (03 §4.4): what the room is set to, and for the host
  a destructive section of its own at the bottom, apart from the settings. A
  view: props in, callbacks out.
-->
<script lang="ts">
  import { Banner, Card, Divider, RoomSettingsSummary, type RoomSettingsView, type TextContent } from "@jetlag/ui";
  import ConfirmSheet from "./ConfirmSheet.svelte";
  import DangerRow from "./DangerRow.svelte";
  import SettingsPage from "./SettingsPage.svelte";

  interface Props {
    settings: RoomSettingsView;
    host: boolean;
    /** Deleting is on its way. */
    deleting: boolean;
    error?: TextContent | undefined;
    onDelete: () => void;
    onDismissError: () => void;
  }

  const { settings, host, deleting, error, onDelete, onDismissError }: Props = $props();

  let confirmOpen = $state(false);
</script>

<SettingsPage name="room-settings-page">
  {#if error !== undefined}
    <Banner tone="danger" title={error} dismissible onDismiss={onDismissError} />
  {/if}
  <Card variant="outlined">
    <RoomSettingsSummary room={settings} />
  </Card>
  {#if host}
    <div class="danger" data-testid="room-danger">
      <Divider />
      <DangerRow label={{ key: "lobby.delete.label" }} name="delete-room" onPress={() => (confirmOpen = true)} />
    </div>
  {/if}
</SettingsPage>

<ConfirmSheet
  bind:open={confirmOpen}
  title={{ key: "lobby.delete.title" }}
  label={{ key: "lobby.delete.label" }}
  consequence={{ key: "lobby.delete.consequence" }}
  disabled={deleting}
  onConfirm={onDelete}
/>

<style>
  .danger {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin-block-start: var(--wp-space-400);
  }
</style>
