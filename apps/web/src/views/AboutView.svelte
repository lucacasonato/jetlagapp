<!--
  Help and about (03 §2.5, P7): what is running, as rows. A view: props in.
  TODO(SCR-03): the help center, contact, licenses, terms and privacy links
  wait for their addresses and pages.
-->
<script lang="ts">
  import { List, ListItem, ListSection, Text, type TextContent } from "@jetlag/ui";
  import SettingsPage from "./SettingsPage.svelte";

  interface Props {
    version: TextContent;
    platform: TextContent;
    locale: TextContent;
  }

  const { version, platform, locale }: Props = $props();

  const rows = $derived([
    { label: { key: "profile.about.version" }, value: version, numeric: true },
    { label: { key: "profile.about.platform" }, value: platform, numeric: false },
    { label: { key: "profile.about.locale" }, value: locale, numeric: false },
  ]);
</script>

<SettingsPage name="profile-about" title={{ key: "profile.about.title" }}>
  <List label={{ key: "profile.about.title" }}>
    <ListSection>
      {#each rows as row (row.label.key)}
        <ListItem title={row.label}>
          {#snippet trailing()}
            <Text msg={row.value} role="callout" tone="secondary" numeric={row.numeric} />
          {/snippet}
        </ListItem>
      {/each}
    </ListSection>
  </List>
</SettingsPage>
