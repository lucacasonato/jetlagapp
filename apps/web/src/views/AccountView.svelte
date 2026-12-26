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
    onInput: () => void;
    onSignOut: () => void;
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
    onInput,
    onSignOut,
    onRevoke,
  }: Props = $props();

  let confirming = $state(false);
</script>

<SettingsPage name="profile-account" wide>
  <div class="column">
    <section class="group" data-testid="account-details">
      <List label={{ key: "profile.account.nameLabel" }}>
        <ListSection footer={{ key: "profile.account.nameHint" }}>
          <li class="field">
            <label class="inline">
              <Text msg={{ key: "profile.account.nameLabel" }} role="body" />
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
                  if (event.key === "Enter") onSave(name);
                }}
              />
            </label>
            {#if nameError !== undefined}
              <Text msg={nameError} role="callout" tone="danger" as="p" />
            {/if}
            {#if dirty || saved}
              <div class="save">
                {#if saved && !dirty}
                  <span data-testid="name-saved">
                    <Tag label={{ key: "profile.account.nameSaved" }} tone="success" icon="ui.check" />
                  </span>
                {:else}
                  <Button label={{ key: "common.action.save" }} variant="primary" loading={saving} onPress={() => onSave(name)} />
                {/if}
              </div>
            {/if}
          </li>
        </ListSection>
      </List>
    </section>

    <section class="group">
      <List label={{ key: "profile.account.emailLabel" }}>
        <ListSection>
          <ListItem
            title={{ key: "profile.account.emailLabel" }}
            subtitle={email ?? { key: "profile.account.emailMissing" }}
          />
        </ListSection>
      </List>
    </section>
  </div>

  <div class="column">
    <section class="group" data-testid="account-devices">
      {#if devices === "loading"}
        <Skeleton shape="text" lines={3} label={{ key: "common.state.loading" }} />
      {:else if devices === "failed"}
        <Banner tone="warning" title={{ key: "profile.account.devicesFailed" }} />
      {:else}
        <List label={{ key: "profile.account.devices" }}>
          <ListSection header={{ key: "profile.account.devices" }}>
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

    <div class="danger" data-testid="account-sign-out">
      <List label={{ key: "profile.signOut.action" }}>
        <ListSection>
          <ListItem title={{ key: "profile.account.signOutHere" }} onPress={() => (confirming = true)} chevron={false} />
        </ListSection>
      </List>
    </div>
  </div>
</SettingsPage>

<Dialog
  bind:open={confirming}
  title={{ key: "profile.signOut.title" }}
  body={{ key: "profile.signOut.body" }}
  actions={[
    { label: { key: "common.action.cancel" }, cancel: true },
    { label: { key: "profile.signOut.action" }, variant: "destructive", onPress: onSignOut },
  ]}
/>

<style>
  .column {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-500);
    min-inline-size: 0;
  }

  .group {
    min-inline-size: 0;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    padding: var(--wp-space-300) var(--wp-space-400);
    background: var(--wp-sys-surface-raised);
    list-style: none;
  }

  .save {
    display: flex;
  }

  /* The name is a row of the form: its label, and the value on the same line
     with no fill of its own. */
  .inline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
  }

  .bare {
    flex: 1;
    min-inline-size: 0;
    padding: var(--wp-space-100) 0;
    border: 0;
    border-radius: var(--wp-radius-sm);
    background: transparent;
    color: var(--wp-sys-text-secondary);
    font: inherit;
    text-align: end;
  }

  .bare:focus {
    color: var(--wp-sys-text-primary);
    outline: none;
  }

  .bare:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
  }

  /* Signing a device out, and out of this one, is red text. */
  .revoke :global(.wp-button) {
    --wp-button-fg: var(--wp-sys-status-danger-fg);
  }

  .danger :global(.item) {
    color: var(--wp-sys-status-danger-fg);
  }
</style>
