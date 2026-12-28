<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import EmojiPicker from "./EmojiPicker.svelte";
  import ReactionPill from "./ReactionPill.svelte";
  import ReactionsDemo from "./ReactionsDemo.svelte";

  const { Story } = defineMeta({
    title: "Feed/Reactions",
    component: ReactionPill,
    parameters: { status: "beta" },
  });

  const none = () => {};
</script>

<!-- A chat to react in. Phone looks: hold a message (or its "More actions" button) for the reactions and actions; web: hover it and press the reaction button. Reactions toggle; the readout shows the last action and the haptics played. -->
<Story name="Interactive">
  {#snippet template()}
    <ReactionsDemo />
  {/snippet}
</Story>

<!-- Phone looks: the held message lifted over the blurred chat, the pill above it with the viewer's own reaction ringed, the actions below. Web: the pill above the hovered message. -->
<Story name="Held">
  {#snippet template()}
    <ReactionsDemo show="open" />
  {/snippet}
</Story>

<!-- The viewer's own message held: the pill and the actions line up with its end, and Delete is red. -->
<Story name="HeldOwn">
  {#snippet template()}
    <ReactionsDemo show="open" target="own" />
  {/snippet}
</Story>

<!-- "+" from the pill: the full picker. A sheet on the phone looks with the message and pill above it, a popover on the web. -->
<Story name="PickerOpen">
  {#snippet template()}
    <ReactionsDemo show="picker" />
  {/snippet}
</Story>

<!-- Editing the default reactions: six slots, the first chosen, and the skin tone. -->
<Story name="EditingDefaults">
  {#snippet template()}
    <ReactionsDemo show="edit" />
  {/snippet}
</Story>

<!-- The pill on its own: no reaction yet, and with the viewer's 🔥 ringed. -->
<Story name="Pill">
  {#snippet template()}
    <Stack gap="400">
      <ReactionPill emoji={["\u{1F44D}", "\u{1F602}", "\u{1F631}", "\u{1F525}", "\u{1F440}", "\u{274C}"]} onPick={none} onMore={none} />
      <ReactionPill emoji={["\u{1F44D}", "\u{1F602}", "\u{1F631}", "\u{1F525}", "\u{1F440}", "\u{274C}"]} selected={["\u{1F525}"]} onPick={none} onMore={none} />
    </Stack>
  {/snippet}
</Story>

<!-- The picker as a panel, as the web popover holds it, with 👍 already used by the viewer. -->
<Story name="PickerPanel">
  {#snippet template()}
    <div class="panel">
      <EmojiPicker layout="popover" selected={["\u{1F44D}"]} onPick={none} />
    </div>
  {/snippet}
</Story>

<style>
  .panel {
    display: inline-block;
    padding: var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-3-shadow);
  }
</style>
