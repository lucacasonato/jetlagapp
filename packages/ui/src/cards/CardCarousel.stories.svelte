<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import PhoneWidth from "../harness/PhoneWidth.svelte";
  import CarouselDemo from "./CarouselDemo.svelte";
  import CardCarousel from "./CardCarousel.svelte";

  const { Story } = defineMeta({
    title: "Cards/CardCarousel",
    component: CardCarousel,
    parameters: { status: "beta" },
  });
</script>

<!-- With a mouse (a device that hovers, with a fine pointer) previous and next buttons sit beside the card in the middle. On a touch screen they are not drawn: swipe. -->
<Story name="Mouse buttons">
  {#snippet template()}
    <PhoneWidth>
      <CarouselDemo start={2} />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- At the first card there is no previous button, at the last no next one. The other button stays where it is. -->
<Story name="Mouse buttons at the ends">
  {#snippet template()}
    <Stack gap="800">
      <PhoneWidth>
        <CarouselDemo start={0} />
      </PhoneWidth>
      <PhoneWidth>
        <CarouselDemo start={4} />
      </PhoneWidth>
    </Stack>
  {/snippet}
</Story>

<!-- A window that is narrow but not a phone: the neighbours show more, and the buttons stay next to the card in the middle. -->
<Story name="Mouse buttons, wide window" globals={{ look: "web" }}>
  {#snippet template()}
    <CarouselDemo start={2} roomy />
  {/snippet}
</Story>
