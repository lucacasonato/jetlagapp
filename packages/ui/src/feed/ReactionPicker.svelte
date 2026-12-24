<!--
  The emoji a viewer can react with (04 §5.6): the quick bar of six, and a
  field for any other emoji (the device's emoji keyboard fills it). Each
  button says what it does and whether the viewer already used it.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import TextField from "../inputs/TextField.svelte";
  import { isSingleEmoji, MAX_EMOJI_LENGTH, QUICK_REACTIONS } from "./emoji.ts";

  interface Props {
    /** The emoji the viewer has already used on this message. */
    selected?: readonly string[];
    quick?: readonly string[];
    /** Offer a field for any other emoji. */
    allowAny?: boolean;
    onPick: (emoji: string) => void;
  }

  const { selected = [], quick = QUICK_REACTIONS, allowAny = true, onPick }: Props = $props();

  const messages = getMessagesContext();
  let custom = $state("");
  const invalid = $derived(custom !== "" && !isSingleEmoji(custom));

  function submit(): void {
    if (!isSingleEmoji(custom)) return;
    onPick(custom);
    custom = "";
  }
</script>

<div class="picker">
  <div class="quick" role="group" aria-label={messages.resolve({ key: "feed.reaction.pickerLabel" })}>
    {#each quick as emoji (emoji)}
      <span class="choice" data-selected={selected.includes(emoji) || undefined}>
        <Pressable
          label={{ key: "feed.reaction.pick", params: { emoji } }}
          pressed={selected.includes(emoji)}
          radius="pill"
          onPress={() => onPick(emoji)}
        >
          <span class="emoji" aria-hidden="true">{emoji}</span>
        </Pressable>
      </span>
    {/each}
  </div>
  {#if allowAny}
    <TextField
      label={{ key: "feed.reaction.other" }}
      bind:value={custom}
      maxlength={MAX_EMOJI_LENGTH}
      enterkeyhint="send"
      error={invalid ? { key: "feed.reaction.otherInvalid" } : undefined}
      onSubmit={submit}
    />
  {/if}
</div>

<style>
  .picker {
    display: grid;
    gap: var(--wp-space-300);
  }

  .quick {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
  }

  .choice {
    display: inline-flex;
    border-radius: var(--wp-radius-pill);
  }

  .choice[data-selected] {
    background: var(--wp-accent-container);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-accent);
  }

  .emoji {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
    font-size: var(--wp-type-title2-size);
    line-height: 1;
  }
</style>
