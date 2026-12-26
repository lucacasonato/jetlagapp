<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { gameMessages } from "@jetlag/fixtures/messages";
  import Card from "../containers/Card.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Surface from "../foundations/Surface.svelte";
  import { SIZE_NAMES } from "./game.ts";
  import SizePill from "./SizePill.svelte";
  import SizePillPicker from "./SizePillPicker.svelte";

  const { Story } = defineMeta({
    title: "Game/SizePill",
    component: SizePill,
    parameters: { status: "beta" },
    args: { size: "medium", display: "short", tone: "solid", selected: false, disabled: false },
    argTypes: {
      size: { control: "radio", options: ["small", "medium", "large"] },
      display: { control: "radio", options: ["letter", "short", "long"] },
      tone: { control: "radio", options: ["solid", "outline"] },
      selected: { control: "boolean" },
      disabled: { control: "boolean" },
    },
  });
</script>

<Story name="Default" />

<!-- Picking a size, as in room creation: a toggle group, with one size not offered. -->
<Story name="Picker">
  {#snippet template()}
    <SizePillPicker />
  {/snippet}
</Story>

<!-- Every size in every display and tone. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    <Stack gap="300">
      {#each ["letter", "short", "long"] as const as display (display)}
        <Inline gap="200" wrap>
          {#each SIZE_NAMES as size (size)}
            <SizePill {size} {display} />
            <SizePill {size} {display} tone="outline" />
            <SizePill {size} {display} tone="outline" selected onPress={() => {}} />
          {/each}
          <SizePill size="large" {display} onPress={() => {}} disabled disabledReason={gameMessages.reason.notOffered} />
        </Inline>
      {/each}
    </Stack>
  {/snippet}
</Story>

<!-- The solid pill on raised surfaces: a card and a sheet. In dark themes both are the colour of the pill field, so the badge frame keeps the pill visible. -->
<Story name="OnRaised">
  {#snippet template()}
    <Stack gap="300">
      <Card variant="elevated">
        <Inline gap="200" wrap>
          {#each SIZE_NAMES as size (size)}
            <SizePill {size} display="long" />
          {/each}
        </Inline>
      </Card>
      <Surface tone="raised" padding="400" radius="lg">
        <Inline gap="200" wrap>
          {#each SIZE_NAMES as size (size)}
            <SizePill {size} display="letter" />
            <SizePill {size} display="short" />
          {/each}
        </Inline>
      </Surface>
    </Stack>
  {/snippet}
</Story>
