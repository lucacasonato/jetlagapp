<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyEdgeNames, storyPeople } from "../storydata.ts";
  import Avatar from "./Avatar.svelte";

  const { Story } = defineMeta({
    title: "Display/Avatar",
    component: Avatar,
    parameters: { status: "beta" },
    args: { size: "lg", ring: "none", loading: false, offline: false },
    argTypes: {
      size: { control: "radio", options: ["xs", "sm", "md", "lg", "xl"] },
      ring: { control: "radio", options: ["none", "seeker", "hider"] },
      presence: {
        control: "radio",
        options: [undefined, "online", "away", "offline"],
      },
      loading: { control: "boolean" },
      offline: { control: "boolean" },
    },
  });
</script>

<Story name="Default">
  {#snippet template(args)}
    <Avatar {...args} name={storyPeople(1)[0]!.name} src={storyPeople(1)[0]!.src} />
  {/snippet}
</Story>

<!-- Sizes, rings, presence and the states, in one grid. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    {@render matrix(storyPeople(6))}
  {/snippet}
</Story>

{#snippet matrix(people: ReturnType<typeof storyPeople>)}
    <Stack gap="400">
      <Inline gap="400" align="end">
        {#each ["xs", "sm", "md", "lg", "xl"] as const as size (size)}
          <Avatar name={people[0]!.name} src={people[0]!.src} {size} />
        {/each}
      </Inline>
      <Inline gap="500" align="center">
        <Avatar name={people[1]!.name} src={people[1]!.src} size="lg" ring="seeker" />
        <Avatar name={people[2]!.name} src={people[2]!.src} size="lg" ring="hider" />
        <Avatar name={people[3]!.name} size="lg" ring="hider" presence="online" />
      </Inline>
      <Inline gap="400" align="center">
        <Avatar name={people[1]!.name} src={people[1]!.src} size="lg" presence="online" />
        <Avatar name={people[2]!.name} src={people[2]!.src} size="lg" presence="away" />
        <Avatar name={people[3]!.name} src={people[3]!.src} size="lg" presence="offline" offline />
        <Avatar name={people[4]!.name} size="lg" loading />
        <Avatar name={people[5]!.name} size="lg" decorative />
      </Inline>
    </Stack>
{/snippet}

<!-- No picture: initials in every script, and names that do not fit. -->
<Story name="Initials">
  {#snippet template()}
    <Inline gap="300">
      {#each [...storyPeople(6).map((p) => p.name), ...storyEdgeNames()] as name, index (index)}
        <Avatar {name} size="lg" />
      {/each}
    </Inline>
  {/snippet}
</Story>
