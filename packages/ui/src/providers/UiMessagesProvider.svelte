<!--
  Supplies the message catalog to the components below (04 §4.7): text props
  that are a `MsgRef` are resolved here for the current locale, and the
  default texts of built-in parts come from `UI_MESSAGE_KEYS`. Messages are
  formatted with the locale of the ThemeProvider and, inside a game, the
  units and time zone of the GameContextProvider. Place it below both.

  Outside a game, distances and areas use `units`: the viewer's preference,
  else the unit system of the device's locale. A nested provider takes its
  parent's.

  Nested inside another UiMessagesProvider it needs no catalog: it takes the
  parent's and reads the nearest game context. That is how part of a tree
  gets its own units or time zone.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { FormatContext, Msg, MsgRef } from "@jetlag/i18n";
  import type { UnitSystem } from "@jetlag/rules";
  import { getGameContext } from "../context/game.ts";
  import {
    getOptionalMessagesContext,
    type MessageCatalog,
    resolveParts,
    resolveText,
    resolveUiMessages,
    setMessagesContext,
  } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";

  interface Props {
    /** Needed at the root. A nested provider takes its parent's. */
    catalog?: MessageCatalog | undefined;
    /**
     * The viewer's units outside a game (the account's preference, else the
     * device's measurement system). A game's units win inside it.
     */
    units?: UnitSystem | undefined;
    /** Called for every message that fails to resolve or format. */
    onError?: ((error: unknown) => void) | undefined;
    children: Snippet;
  }

  const { catalog: given, units: own, onError, children }: Props = $props();

  const parent = getOptionalMessagesContext();
  const theme = getThemeContext();
  const game = getGameContext();

  const catalog = $derived.by((): MessageCatalog => {
    const found = given ?? parent?.catalog;
    if (found === undefined) {
      throw new Error("A root UiMessagesProvider needs a catalog.");
    }
    return found;
  });

  const viewerUnits = $derived(own ?? parent?.formatContext.units);
  const formatContext = $derived<FormatContext>({
    locale: theme.locale,
    ...(game === undefined
      ? viewerUnits === undefined ? {} : { units: viewerUnits }
      : { units: game.units, timeZone: game.timeZone }),
    ...(onError === undefined ? {} : { onError }),
  });

  const ui = $derived(resolveUiMessages(catalog, formatContext));

  setMessagesContext({
    get catalog() {
      return catalog;
    },
    get locale() {
      return theme.locale;
    },
    get dir() {
      return theme.dir;
    },
    get formatContext() {
      return formatContext;
    },
    get ui() {
      return ui;
    },
    resolve: (text: TextContent) => resolveText(catalog, text, formatContext),
    resolveParts: (text: Msg | MsgRef) =>
      resolveParts(catalog, text, formatContext),
  });
</script>

{@render children()}
