<!--
  Account (03 §2.5, P2): one grouped form. The name is editable in its own
  row, the email is a value row, the devices are rows with when they were last
  active, and signing out is red text in the last row. A view: everything
  comes in as props, every action goes out as a callback.
  TODO(SCR-03): the optional photo (`MediaPicker`) needs the media upload
  client, and the passkey list needs a route that lists them.
-->
<script lang="ts">
  import {
    Banner,
    Button,
    Dialog,
    List,
    ListItem,
    ListSection,
    Skeleton,
    Icon,
    Tag,
    Text,
    type TextContent,
    type UserText,
  } from "@jetlag/ui";
  import SettingsPage from "./SettingsPage.svelte";
  import type { DeviceRow } from "./profile.ts";

  interface Props {
    name?: string;
    email?: UserText | undefined;
    /** The name differs from the saved one. */
    dirty?: boolean;
    /** Saving the name is in flight. */
    saving?: boolean;
    /** Why the name was not accepted or not saved. */
    nameError?: TextContent | undefined;
    /** The name was saved just now. */
    saved?: boolean;
    /** `"loading"` or `"failed"` stand in for the list. */
    devices: readonly DeviceRow[] | "loading" | "failed";
    onSave: (name: string) => void;
    /** Escape: put the saved name back. */
    onRevert: () => void;
    onInput: () => void;
    onSignOut: () => void;
    /** Sign out was pressed: the controller counts what is unsent, then opens the dialog. */
    onAskSignOut: () => void;
    /** The dialog is open. */
    confirming?: boolean;
    /** Changes not sent yet: signing out drops them, so the dialog says so. */
    unsent?: number;
    onRevoke: (deviceId: string) => void;
  }

  let {
    name = $bindable(""),
    email,
    dirty = false,
    saving = false,
    nameError,
    saved = false,
    devices,
    onSave,
    onRevert,
    onInput,
    onSignOut,
    onAskSignOut,
    confirming = $bindable(false),
    unsent = 0,
    onRevoke,
  }: Props = $props();


  /** Saves a name that was changed. Leaving the field or Enter does it. */
  function save(): void {
    if (dirty && !saving) onSave(name);
  }
</script>

<SettingsPage name="profile-account" title={{ key: "profile.account.title" }}>
  <section class="group" data-testid="account-details">
    <div class="head"><Text msg={{ key: "profile.home.title" }} role="footnote" tone="secondary" /></div>
    <List label={{ key: "profile.home.title" }}>
      <ListSection>
        <li class="field">
          <label class="inline">
            <span class="label">
              <span class="label-line">
                <Text msg={{ key: "profile.account.nameLabel" }} role="body" />
                <!-- Saved: a quiet check by the label, for a moment. -->
                <span role="status">
                  {#if saved && !dirty}
                    <span class="done" data-testid="name-saved">
                      <Icon name="ui.check" size="sm" />
                      <Text msg={{ key: "profile.account.nameSaved" }} role="footnote" tone="secondary" />
                    </span>
                  {/if}
                </span>
              </span>
              <Text msg={{ key: "profile.account.nameHint" }} role="footnote" tone="secondary" />
            </span>
            <span class="control" data-invalid={nameError !== undefined || undefined}>
              <input
                class="bare"
                type="text"
                bind:value={name}
                autocomplete="nickname"
                enterkeyhint="done"
                disabled={saving}
                aria-invalid={nameError === undefined ? undefined : "true"}
                oninput={() => onInput()}
                onkeydown={(event) => {
                  if (event.key === "Enter") save();
                  // Escape gives the saved name back.
                  else if (event.key === "Escape") onRevert();
                }}
                onblur={save}
              />
              <span class="pencil" aria-hidden="true"><Icon name="ui.edit" size="sm" /></span>
            </span>
          </label>
          {#if nameError !== undefined}
            <Text msg={nameError} role="callout" tone="danger" as="p" />
          {/if}
        </li>
        <ListItem
          title={{ key: "profile.account.emailLabel" }}
          subtitle={email ?? { key: "profile.account.emailMissing" }}
        />
      </ListSection>
    </List>
  </section>

  <section class="group" data-testid="account-devices">
    <div class="head"><Text msg={{ key: "profile.account.devices" }} role="footnote" tone="secondary" /></div>
    {#if devices === "loading"}
      <Skeleton shape="text" lines={3} label={{ key: "common.state.loading" }} />
    {:else if devices === "failed"}
      <Banner tone="warning" title={{ key: "profile.account.devicesFailed" }} />
    {:else}
      <List label={{ key: "profile.account.devices" }}>
        <ListSection>
          {#each devices as device (device.id)}
            <ListItem title={device.title} subtitle={device.activity}>
              {#snippet trailing()}
                {#if device.current}
                  <Tag label={{ key: "profile.account.thisDevice" }} tone="accent" />
                {:else}
                  <span class="revoke">
                    <Button
                      label={{ key: "profile.account.deviceSignOut" }}
                      variant="tertiary"
                      onPress={() => onRevoke(device.id)}
                    />
                  </span>
                {/if}
              {/snippet}
            </ListItem>
          {/each}
        </ListSection>
      </List>
    {/if}
  </section>

  <!-- Beside the list of settings, which has Sign out, this row is not drawn. -->
  <section class="group phone-only danger" data-testid="account-sign-out">
    <div class="head"></div>
    <List label={{ key: "profile.signOut.action" }}>
      <ListSection>
        <ListItem title={{ key: "profile.account.signOutHere" }} onPress={onAskSignOut} chevron={false} />
      </ListSection>
    </List>
  </section>
</SettingsPage>

<Dialog
  bind:open={confirming}
  title={{ key: "profile.signOut.title" }}
  body={unsent > 0 ? { key: "profile.signOut.unsent", params: { count: unsent } } : { key: "profile.signOut.body" }}
  actions={[
    { label: { key: "common.action.cancel" }, cancel: true },
    { label: { key: "profile.signOut.action" }, variant: "destructive", onPress: onSignOut },
  ]}
/>

<style>
  /* One gap between groups, each with a heading line of the same height. */
  .group {
    min-inline-size: 0;
  }

  .head {
    display: flex;
    align-items: flex-end;
    min-block-size: 2rem;
    padding: 0 var(--wp-space-400) var(--wp-space-100);
  }

  :global([data-profile-wide]) .phone-only {
    display: none;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300) var(--wp-space-400);
    background: var(--wp-sys-surface-raised);
    list-style: none;
  }

  .label {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--wp-space-050);
  }

  .label-line {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .done {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }

  .inline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
  }

  /* The value is a field that shows it is one: an outline on hover and when
     focused, and a pencil until then. */
  .control {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--wp-space-100);
    min-inline-size: 0;
    padding-inline: var(--wp-space-200);
    border: 1px solid transparent;
    border-radius: var(--wp-radius-sm);
  }

  .control:hover {
    border-color: var(--wp-sys-border-default);
  }

  .control:focus-within {
    border-color: var(--wp-sys-focus-ring);
    box-shadow: 0 0 0 1px var(--wp-sys-focus-ring);
  }

  .control[data-invalid] {
    border-color: var(--wp-sys-status-danger-fg);
  }

  .bare {
    flex: 1;
    min-inline-size: 0;
    padding: var(--wp-space-200) 0;
    border: 0;
    background: transparent;
    color: var(--wp-sys-text-secondary);
    font: inherit;
    text-align: end;
  }

  .bare:focus {
    color: var(--wp-sys-text-primary);
    outline: none;
  }

  .pencil {
    display: inline-flex;
    flex: none;
    color: var(--wp-sys-text-tertiary);
  }

  .control:focus-within .pencil {
    display: none;
  }

  /* Signing a device out, and out of this one, is red text. The button's own
     padding is taken back, so its word ends where the "This device" tag does. */
  .revoke {
    margin-inline-end: calc(var(--wp-space-400) * -1);
  }

  .revoke :global(.wp-button) {
    --wp-button-fg: var(--wp-sys-status-danger-fg);
  }

  .danger :global(.item) {
    color: var(--wp-sys-status-danger-fg);
  }
</style>
