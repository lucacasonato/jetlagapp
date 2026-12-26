<!--
  The Profile tab (03 §2.5, P1): who is signed in as the first row, like the
  account row of a system settings page, then the rows to the settings pages,
  and sign out in a group of its own. A view: everything comes in as props,
  every action goes out as a callback.
-->
<script lang="ts">
  import {
    Avatar,
    Dialog,
    Icon,
    List,
    ListItem,
    ListSection,
    Text,
    type UserText,
  } from "@jetlag/ui";
  import SettingsPage from "./SettingsPage.svelte";

  interface Props {
    /** `undefined`: no name yet. */
    name?: UserText | undefined;
    email?: UserText | undefined;
    /** `undefined` while it is not known (the entitlements did not load). */
    baseUnlocked?: boolean | undefined;
    onOpen: (path: string) => void;
    onSignOut: () => void;
  }

  const { name, email, baseUnlocked, onOpen, onSignOut }: Props = $props();

  let confirming = $state(false);
</script>

<SettingsPage name="profile-home">
  <div data-testid="profile-card">
    <List label={{ key: "profile.row.account" }}>
      <ListSection>
        <ListItem
          title={name ?? { key: "profile.home.noName" }}
          subtitle={email}
          onPress={() => onOpen("/profile/account")}
          chevron
        >
          {#snippet leading()}
            {#if name !== undefined}
              <Avatar {name} size="lg" decorative />
            {/if}
          {/snippet}
        </ListItem>
      </ListSection>
    </List>
  </div>

  <List label={{ key: "profile.home.heading" }}>
    <ListSection>
      <ListItem title={{ key: "profile.row.unlocks" }} onPress={() => onOpen("/profile/unlocks")} chevron>
        {#snippet trailing()}
          {#if baseUnlocked === true}
            <span class="state">
              <Icon name="ui.check" size="sm" />
              <Text msg={{ key: "unlock.state.unlocked" }} role="callout" tone="secondary" />
            </span>
          {:else if baseUnlocked === false}
            <Text msg={{ key: "unlock.state.locked" }} role="callout" tone="secondary" />
          {/if}
        {/snippet}
      </ListItem>
      <ListItem
        title={{ key: "profile.row.preferences" }}
        subtitle={{ key: "profile.row.preferencesHint" }}
        onPress={() => onOpen("/profile/preferences")}
      />
      <ListItem
        title={{ key: "profile.row.about" }}
        subtitle={{ key: "profile.row.aboutHint" }}
        onPress={() => onOpen("/profile/about")}
      />
    </ListSection>
  </List>

  <div class="danger" data-testid="sign-out">
    <List label={{ key: "profile.signOut.action" }}>
      <ListSection>
        <ListItem title={{ key: "profile.signOut.action" }} onPress={() => (confirming = true)} chevron={false} />
      </ListSection>
    </List>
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
  .state {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    color: var(--wp-sys-text-secondary);
  }

  /* Sign out is red text in a group of its own. */
  .danger :global(.item) {
    color: var(--wp-sys-status-danger-fg);
  }
</style>
