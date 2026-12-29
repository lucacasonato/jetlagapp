<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { displayMessages } from "@jetlag/fixtures/messages";
  import Avatar from "../display/Avatar.svelte";
  import Tag from "../display/Tag.svelte";
  import ForcedStates from "../harness/ForcedStates.svelte";
  import { storyPeople } from "../storydata.ts";
  import List from "./List.svelte";
  import ListItem from "./ListItem.svelte";
  import ListSection from "./ListSection.svelte";

  const { Story } = defineMeta({
    title: "Containers/List",
    component: List,
    parameters: { status: "beta" },
  });
</script>

<!-- Rows with a leading avatar, a subtitle, trailing content and a chevron. -->
<Story name="Default">
  {#snippet template()}
    {@render rows(storyPeople(3))}
  {/snippet}
</Story>

{#snippet rows(people: ReturnType<typeof storyPeople>)}
  <List>
    <ListSection header={displayMessages.list.header} footer={displayMessages.list.footer}>
      <ListItem title={displayMessages.row.title} subtitle={displayMessages.row.subtitle} onPress={() => {}}>
        {#snippet leading()}<Avatar name={people[0]!.name} src={people[0]!.src} decorative />{/snippet}
      </ListItem>
      <ListItem title={displayMessages.row.title} onPress={() => {}}>
        {#snippet leading()}<Avatar name={people[1]!.name} src={people[1]!.src} decorative />{/snippet}
        {#snippet trailing()}<Tag label={displayMessages.row.trailing} tone="success" />{/snippet}
      </ListItem>
      <ListItem title={displayMessages.row.long} subtitle={displayMessages.row.long}>
        {#snippet leading()}<Avatar name={people[2]!.name} decorative />{/snippet}
      </ListItem>
      <ListItem title={displayMessages.row.title} disabled onPress={() => {}} />
    </ListSection>
  </List>
{/snippet}

<!-- Inset grouping in every look, and rows with swipe actions (and the menu that duplicates them). -->
<Story name="Sections">
  {#snippet template()}
    <List inset>
      <ListSection inset header={displayMessages.list.header}>
        <ListItem title={displayMessages.row.title} onPress={() => {}} />
        <ListItem
          title={displayMessages.row.title}
          subtitle={displayMessages.row.subtitle}
          actions={[
            { label: displayMessages.action.rename },
            { label: displayMessages.action.delete, variant: "destructive" },
          ]}
        />
      </ListSection>
      <ListSection header={displayMessages.list.header}>
        <ListItem title={displayMessages.row.title} />
      </ListSection>
    </List>
  {/snippet}
</Story>

<!--
  A pressable row with a trailing "More" button, in every state, forced. The row
  is one surface: hover and press (the iOS highlight, the Android ripple) fill
  it to the edges. The touch looks swipe and keep the button for the keyboard,
  so it shows when it has focus. Rows: rest, hover, pointer on the button,
  pressed, keyboard focus.
-->
<Story name="Row with actions">
  {#snippet template()}
    <ForcedStates
      forced={[
        { target: ".wp-split-row", state: "hover", index: 1 },
        { target: ".wp-split-row", state: "hover", index: 2 },
        { target: ".actions .pressable", state: "hover", index: 2 },
        { target: ".wp-split-row", state: "press", index: 3 },
      ]}
      focus=".wp-split-row > .pressable"
      focusIndex={4}
    >
      <List inset>
        <ListSection inset header={displayMessages.list.header}>
          {#each [0, 1, 2, 3, 4] as n (n)}
            <ListItem
              title={displayMessages.row.title}
              subtitle={displayMessages.row.subtitle}
              onPress={() => {}}
              actions={[
                { label: displayMessages.action.rename },
                { label: displayMessages.action.delete, variant: "destructive" },
              ]}
            />
          {/each}
        </ListSection>
      </List>
    </ForcedStates>
  {/snippet}
</Story>
