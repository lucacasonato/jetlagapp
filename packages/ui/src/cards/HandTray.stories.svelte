<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import PhoneWidth from "../harness/PhoneWidth.svelte";
  import { PLAYABLE } from "./cards.ts";
  import { STORY_CARDS, storyCard, storyGermanHand, storyHand } from "../storydata-cards.ts";
  import HandDemo from "./HandDemo.svelte";
  import HandTray from "./HandTray.svelte";

  const { Story } = defineMeta({
    title: "Cards/HandTray",
    component: HandTray,
    parameters: { status: "beta" },
  });
</script>

<!-- The hand at its limit: the slots turn to warning. A card that cannot be played says why. The visual baseline. -->
<Story name="Hider">
  {#snippet template()}
    <Stack gap="800">
      <HandTray viewer="hider" cards={storyHand("M", 3)} limit={6} />
      <HandTray
        viewer="hider"
        cards={storyHand("M", 6)}
        limit={6}
        playability={{
          "hand-1": PLAYABLE,
          "hand-2": { playable: false, reason: cardMessages.reason.blocking },
        }}
        onPlay={() => {}}
        onDetails={() => {}}
      />
      <HandTray viewer="hider" cards={[]} limit={6} />
    </Stack>
  {/snippet}
</Story>

<!-- Over the limit: a banner says how many to discard, each card offers Discard. Playing a card also counts. -->
<Story name="Overflow">
  {#snippet template()}
    <HandDemo />
  {/snippet}
</Story>

<!-- An expanded limit (Draw 1 Expand 1 played twice) and no limit (Open Mind). -->
<Story name="Limits">
  {#snippet template()}
    <Stack gap="800">
      <HandTray viewer="hider" cards={storyHand("M", 7)} limit={8} />
      <HandTray viewer="hider" cards={[...storyHand("M", 8), storyCard(STORY_CARDS.nothing, "M", "n-1")]} limit="unlimited" />
    </Stack>
  {/snippet}
</Story>

<!-- The docked strip above the tab bar: count, time in hand and a thumbnail per card. -->
<Story name="Docked">
  {#snippet template()}
    <HandTray viewer="hider" cards={storyHand("M", 6)} limit={6} display="docked" onExpand={() => {}} />
  {/snippet}
</Story>

<!-- On a phone the hand is a carousel: one full-size card in the middle, the neighbours peeking, actions under the card, dots and a count below. -->
<Story name="Phone carousel">
  {#snippet template()}
    <PhoneWidth>
      <HandTray
        viewer="hider"
        cards={storyHand("M", 5)}
        limit={6}
        playability={{ "hand-2": { playable: false, reason: cardMessages.reason.blocking } }}
        onPlay={() => {}}
        onDetails={() => {}}
      />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- German text at phone width: the long names and texts stay inside the cards. -->
<Story name="Phone, German" globals={{ look: "ios", locale: "de" }}>
  {#snippet template()}
    <PhoneWidth>
      <HandTray viewer="hider" cards={storyGermanHand()} limit={6} onPlay={() => {}} onDetails={() => {}} />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- A hand that is over the limit, on a phone: the banner and Discard on every card. -->
<Story name="Phone overflow">
  {#snippet template()}
    <PhoneWidth>
      <HandDemo />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- The grid and list layouts. The grid is a wrapping row at any width. -->
<Story name="Layouts">
  {#snippet template()}
    <Stack gap="800">
      <HandTray viewer="hider" cards={storyHand("M", 5)} limit={6} layout="grid" />
      <HandTray viewer="hider" cards={storyHand("M", 3)} limit={6} layout="list" />
    </Stack>
  {/snippet}
</Story>

<!-- What a seeker may see: a number. There is no card, id or value to pass. -->
<Story name="Seeker">
  {#snippet template()}
    <Stack gap="300" align="start">
      <HandTray viewer="seeker" count={4} />
      <HandTray viewer="seeker" count={1} limit={6} />
      <HandTray viewer="seeker" count={9} limit="unlimited" />
    </Stack>
  {/snippet}
</Story>
