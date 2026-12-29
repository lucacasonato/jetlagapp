<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Sheet from "./Sheet.svelte";
  import SheetDemo from "./SheetDemo.svelte";

  const { Story } = defineMeta({
    title: "Overlays/Sheet",
    component: Sheet,
    parameters: { status: "beta" },
    args: { size: "medium" },
    argTypes: {
      size: { control: "radio", options: ["fit", "medium", "large", "full"] },
    },
  });
</script>

<!-- Closed, with the button that opens it. The interaction tests start here. -->
<Story name="Trigger">
  {#snippet template(args)}
    <SheetDemo {...args} />
  {/snippet}
</Story>

<!-- Open at the medium detent, with the large detent above it. The visual baseline. -->
<Story name="Open">
  {#snippet template(args)}
    <SheetDemo initiallyOpen {...args} />
  {/snippet}
</Story>

<!-- Fits its content. -->
<Story name="Fit">
  {#snippet template()}
    <SheetDemo initiallyOpen size="fit" paragraphs={1} />
  {/snippet}
</Story>

<!-- Blocking: it cannot be dismissed. Drag it or use the grabber to lower it to the header; tap the header to raise it. -->
<Story name="Blocking">
  {#snippet template()}
    <SheetDemo initiallyOpen blocking />
  {/snippet}
</Story>

<!-- Blocking, lowered: the header on a phone, a slim tab at the edge on a wide window. The page behind works. -->
<Story name="Blocking lowered">
  {#snippet template()}
    <SheetDemo initiallyOpen blocking initialDetent="peek" page />
  {/snippet}
</Story>

<!-- On a wide window a blocking or persistent sheet is a side panel that keeps its room: the page reflows beside it. "Hide panel" collapses it to a tab. -->
<Story name="Side panel">
  {#snippet template()}
    <SheetDemo initiallyOpen blocking page />
  {/snippet}
</Story>

<!-- Leaving the screen with the sheet open takes the sheet with it, at any width. "Leave game" works while it is lowered. -->
<Story name="Leave with the sheet open">
  {#snippet template()}
    <SheetDemo initiallyOpen blocking initialDetent="peek" leavable />
  {/snippet}
</Story>

<!-- Open while its screen is replaced three times (a tab switch): one sheet stays. -->
<Story name="Remounted">
  {#snippet template()}
    <SheetDemo initiallyOpen blocking remounts={3} />
  {/snippet}
</Story>

<!-- Persistent: not modal, no scrim, three detents. The page behind stays usable. -->
<Story name="Persistent">
  {#snippet template()}
    <SheetDemo initiallyOpen persistent />
  {/snippet}
</Story>
