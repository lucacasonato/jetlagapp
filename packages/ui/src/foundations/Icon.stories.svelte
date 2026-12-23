<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { fixtureMessages } from "@jetlag/fixtures/messages";
  import { iconNames, type IconName } from "@jetlag/tokens";
  import Inline from "./Inline.svelte";
  import Icon from "./Icon.svelte";
  import Stack from "./Stack.svelte";

  const { Story } = defineMeta({
    title: "Foundations/Icon",
    component: Icon,
    parameters: { status: "beta" },
    args: { name: "category.radar", size: "lg", container: "none" },
    argTypes: {
      name: { control: "select", options: iconNames },
      size: { control: "radio", options: ["sm", "md", "lg", "xl"] },
      container: { control: "radio", options: ["none", "hexagon"] },
    },
  });

  const labels: Partial<Record<IconName, typeof fixtureMessages.icon.radar>> = {
    "category.radar": fixtureMessages.icon.radar,
    "card.curse": fixtureMessages.icon.curse,
    "card.powerup": fixtureMessages.icon.powerup,
    "card.timeBonus": fixtureMessages.icon.timeBonus,
  };
</script>

<Story name="Default" />

<!-- Every icon at every size. An icon without a label is hidden from screen readers. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="400">
      {#each ["sm", "md", "lg", "xl"] as const as size (size)}
        <Inline gap="300" align="center">
          {#each iconNames as name (name)}
            <Icon {name} {size} />
          {/each}
        </Inline>
      {/each}
    </Stack>
  {/snippet}
</Story>

<Story name="Labelled">
  {#snippet template()}
    <Inline gap="400" align="center">
      {#each iconNames as name (name)}
        {@const label = labels[name]}
        {#if label !== undefined}
          <Icon {name} size="lg" {label} />
        {/if}
      {/each}
    </Inline>
  {/snippet}
</Story>

<Story name="Hexagon container">
  {#snippet template()}
    <Inline gap="400" align="center">
      {#each ["card.curse", "card.powerup", "card.timeBonus"] as const as name (name)}
        <Icon {name} size="lg" container="hexagon" />
      {/each}
    </Inline>
  {/snippet}
</Story>
