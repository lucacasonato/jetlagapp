<!--
  The list of settings (03 §2.5, P1): who is signed in, the rows to the
  settings pages, and sign out in a group of its own. A view: everything comes
  in as props, every action goes out as a callback.

  On a phone it is the Profile tab: grouped rows, with the account as the
  first row like the account row of a system settings page. From a wide window
  it sits beside the open page (`selected` is that page): the same pages as a
  navigation list with the open one marked.
-->
<script lang="ts">
  import {
    Avatar,
    Dialog,
    getMessagesContext,
    Heading,
    Icon,
    List,
    ListItem,
    ListSection,
    Text,
    type UserText,
  } from "@jetlag/ui";
  import SettingsPage from "./SettingsPage.svelte";
  import type { ProfileSection } from "./profile.ts";

  interface Props {
    /** `undefined`: no name yet. */
    name?: UserText | undefined;
    email?: UserText | undefined;
    /** `undefined` while it is not known (the entitlements did not load). */
    baseUnlocked?: boolean | undefined;
    /** Set when the list is beside the open page. */
    selected?: ProfileSection | undefined;
    /** An admin also gets the screen that approves a code of the admin CLI. */
    admin?: boolean;
    onOpen: (path: string) => void;
    onSignOut: () => void;
    /** Sign out was pressed: the controller counts what is unsent, then opens the dialog. */
    onAskSignOut: () => void;
    /** The dialog is open. */
    confirming?: boolean;
    /** Changes not sent yet: signing out drops them, so the dialog says so. */
    unsent?: number;
  }

  let { name, email, baseUnlocked, selected, admin = false, onOpen, onSignOut, onAskSignOut, confirming = $bindable(false), unsent = 0 }: Props = $props();

  const messages = getMessagesContext();

  const PAGES = [
    { id: "account", path: "/profile/account", title: { key: "profile.row.account" } },
    { id: "unlocks", path: "/profile/unlocks", title: { key: "profile.row.unlocks" } },
    { id: "notifications", path: "/profile/notifications", title: { key: "profile.row.notifications" } },
    { id: "preferences", path: "/profile/preferences", title: { key: "profile.row.preferences" } },
    { id: "about", path: "/profile/about", title: { key: "profile.row.about" } },
  ] as const;
  const ADMIN = { id: "admin", path: "/profile/admin", title: { key: "profile.row.admin" } } as const;
  const pages = $derived(admin ? [...PAGES, ADMIN] : PAGES);
</script>

{#if selected !== undefined}
  <nav class="pane" data-testid="profile-home" aria-label={messages.resolve({ key: "profile.home.title" })}>
    <div class="who" data-testid="profile-card">
      {#if name !== undefined}
        <Avatar {name} size="lg" decorative />
      {/if}
      <div class="who-text">
        <Heading msg={name ?? { key: "profile.home.noName" }} level={2} />
        {#if email !== undefined}
          <Text msg={email} role="callout" tone="secondary" maxLines={1} />
        {/if}
      </div>
    </div>

    <ul class="nav">
      {#each pages as page (page.id)}
        <li>
          <a
            class="link"
            href={page.path}
            aria-current={selected === page.id ? "page" : undefined}
            data-selected={selected === page.id || undefined}
            onclick={(event) => {
              // The router takes it: the list stays and the page changes.
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              onOpen(page.path);
            }}
          >
            <Text msg={page.title} role="body" tone="inherit" />
            {#if page.id === "unlocks" && baseUnlocked === true}
              <span class="state"><Icon name="ui.check" size="sm" /></span>
            {/if}
          </a>
        </li>
      {/each}
    </ul>

    <div class="out" data-testid="sign-out">
      <button class="link danger" type="button" onclick={onAskSignOut}>
        <Text msg={{ key: "profile.signOut.action" }} role="body" tone="inherit" />
      </button>
    </div>
  </nav>
{:else}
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
          title={{ key: "profile.row.notifications" }}
          subtitle={{ key: "profile.row.notificationsHint" }}
          onPress={() => onOpen("/profile/notifications")}
        />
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

    {#if admin}
      <div data-testid="profile-admin">
        <List label={{ key: "profile.row.admin" }}>
          <ListSection>
            <ListItem
              title={{ key: "profile.row.admin" }}
              subtitle={{ key: "profile.row.adminHint" }}
              onPress={() => onOpen("/profile/admin")}
            />
          </ListSection>
        </List>
      </div>
    {/if}

    <div class="danger" data-testid="sign-out">
      <List label={{ key: "profile.signOut.action" }}>
        <ListSection>
          <ListItem title={{ key: "profile.signOut.action" }} onPress={onAskSignOut} chevron={false} />
        </ListSection>
      </List>
    </div>
  </SettingsPage>
{/if}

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

  .pane {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .who {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-200);
    padding-inline: var(--wp-space-200);
    min-inline-size: 0;
  }

  .who-text {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .nav {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-050);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .link {
    display: flex;
    align-items: center;
    justify-content: space-between;
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-300);
    border: 0;
    border-radius: var(--wp-radius-md);
    background: transparent;
    color: var(--wp-sys-text-primary);
    font: inherit;
    text-align: start;
    text-decoration: none;
    cursor: pointer;
  }

  .link:hover {
    background: var(--wp-sys-surface-sunken);
  }

  .link[data-selected] {
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 0 0 0 1px var(--wp-sys-border-subtle);
    font-weight: 600;
  }

  .link:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: 2px;
  }

  .danger.link,
  .link.danger {
    color: var(--wp-sys-status-danger-fg);
  }

  .out {
    padding-block-start: var(--wp-space-200);
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }
</style>
