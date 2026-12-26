<!--
  Drives the shell's native tab bar from a layout (05 §1.4). With
  `app.chrome === "native"` the web `TabBar` only reserves room, so a layout
  that shows tabs has to render this too, or the screen has no navigation at
  all. Elsewhere it does nothing. Plain screens render it with no items to
  hide the bar.
-->
<script lang="ts">
  import { connectNativeTabs, type NavItem } from "@jetlag/ui";
  import { getAppContext } from "./context.ts";
  import {
    type NativeTabsClaim,
    nativeTabsHub,
  } from "./controllers/native-tabs.ts";

  interface Props {
    /** Labels are message references into the native catalog. */
    items: readonly NavItem[];
    value?: string | undefined;
    onSelect?: ((id: string) => void) | undefined;
    onReselect?: ((id: string) => void) | undefined;
  }

  const { items, value, onSelect, onReselect }: Props = $props();

  const { app } = getAppContext();
  const hub = app.chrome === "native" ? nativeTabsHub(app.bridge, connectNativeTabs) : null;

  let claim: NativeTabsClaim | undefined;

  // Declared first, so it runs before the effect that sends the items.
  $effect(() => {
    if (hub === null) return;
    const mine = hub.claim({
      onSelect: (id) => onSelect?.(id),
      onReselect: (id) => onReselect?.(id),
    });
    claim = mine;
    return () => {
      mine.release();
      claim = undefined;
    };
  });

  $effect(() => {
    claim?.setItems(items);
    if (value !== undefined) claim?.select(value);
  });
</script>
