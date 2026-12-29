<!--
  Actions at the end of the screen's top bar, declared from inside the screen's
  content (04 §3.5): the "+" of a list ("New map", "Create room" and "Join with
  a code" in a menu). The `StackScreen` draws them after the actions its props
  give, so a view that owns what they do (a dialog it opens) can say so where
  it is written. Nothing is drawn here. Outside a screen it does nothing.
-->
<script lang="ts">
  import { getScreenFootContext } from "./screen-foot.ts";
  import type { BarAction } from "./types.ts";

  interface Props {
    actions: readonly BarAction[];
  }

  const { actions }: Props = $props();

  const screen = getScreenFootContext();

  $effect(() => {
    if (actions.length === 0) return;
    return screen?.claimActions(actions);
  });
</script>
