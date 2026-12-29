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
    <CarouselDemo start={2} roomy />
  {/snippet}
</Story>

<!-- Under 26rem the neighbours peek too close for the buttons, so a phone-width carousel has none, even with a mouse: swipe, the dots and the arrow keys move it. -->
<Story name="No mouse buttons at phone width">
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
      <CarouselDemo start={0} roomy />
      <CarouselDemo start={4} roomy />
    </Stack>
  {/snippet}
</Story>

<!-- A window that is narrow but not a phone: the neighbours show more, and the buttons stay next to the card in the middle. -->
<Story name="Mouse buttons, wide window" globals={{ look: "web" }}>
  {#snippet template()}
    <CarouselDemo start={2} roomy />
  {/snippet}
</Story>

<!-- A screen that has other things to fit sets --carousel-max-height. Every card is as tall as the tallest, which shrinks its text until it fits, so the pager and the actions stay on the screen. -->
<Story name="Fits a height">
  {#snippet template()}
    <PhoneWidth>
      <CarouselDemo start={1} maxHeight="22rem" />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- When the text does not fit even at the smallest size, the card keeps the height and its text scrolls inside, fading at the cut edge. The actions under the cards stay on the screen. -->
<Story name="Text scrolls when it cannot fit">
  {#snippet template()}
    <PhoneWidth>
      <CarouselDemo start={1} maxHeight="16rem" overflowing />
    </PhoneWidth>
  {/snippet}
</Story>
