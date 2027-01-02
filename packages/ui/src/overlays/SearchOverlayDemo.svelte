<!--
  Story harness for SearchOverlay and SearchTrigger: a station search, with
  the nearest stations while the query is empty and the matches, at most 20,
  while typing. The story is its controller: it keeps the query and filters.
  What was picked is shown for the interaction tests.
-->
<script lang="ts">
  import {
    controlMessages,
    searchDistance,
    searchMore,
  } from "@jetlag/fixtures/controls-messages";
  import { value as valueMessage } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import SearchTrigger from "../inputs/SearchTrigger.svelte";
  import { type SearchItem, searchText } from "../inputs/search.ts";
  import { userText } from "../msg.ts";
  import { handleBack } from "../nav/back.ts";
  import SearchOverlay from "./SearchOverlay.svelte";

  interface Props {
    initiallyOpen?: boolean;
    initialQuery?: string;
  }

  const { initiallyOpen = false, initialQuery = "" }: Props = $props();

  // Names and how far each is, in metres.
  const STATIONS: readonly (readonly [string, number])[] = [
    ["Zürich HB", 420],
    ["Zürich Stadelhofen", 1350],
    ["Zürich Hardbrücke", 2100],
    ["Zürich Oerlikon", 4800],
    ["Zürich Altstetten", 3900],
    ["Zürich Enge", 1900],
    ["Zürich Wiedikon", 2400],
    ["Zürich Selnau", 1600],
    ["Zürich Tiefenbrunnen", 2900],
    ["Zürich Wipkingen", 2600],
    ["Zürich Flughafen", 9800],
    ["Zürich Binz", 3100],
    ["Zürich Giesshübel", 2700],
    ["Zürich Saalsporthalle", 3300],
    ["Zürich Leimbach", 5400],
    ["Zürich Wollishofen", 4300],
    ["Zürich Affoltern", 6200],
    ["Zürich Seebach", 6900],
    ["Zürich Balgrist", 3700],
    ["Zürich Stettbach", 6400],
    ["Zürich Brunau", 3600],
    ["Zürich Manegg", 4700],
    ["Zürich Friesenberg", 3500],
    ["Zürich Schweighof", 4100],
    ["Zürich Triemli", 4400],
    ["Zürich Uitikon Waldegg", 5900],
    ["Zürich Mürgli", 3800],
    ["Zürich Hegibachplatz", 2300],
    ["Zürich Rehalp", 3400],
    ["Bahnhof Museumstrasse", 380],
    ["Bellevue", 1100],
    ["Central", 620],
    ["Paradeplatz", 890],
    ["Rennweg", 540],
    ["Löwenplatz", 470],
    ["Sihlpost", 510],
    ["Stauffacher", 1300],
    ["Bürkliplatz", 1200],
    ["Bezirksgebäude", 1500],
    ["Limmatplatz", 900],
    ["Escher-Wyss-Platz", 1700],
    ["Kunsthaus", 1250],
    ["ETH/Universitätsspital", 1050],
    ["Haldenegg", 800],
  ];
  const LIMIT = 20;
  const NEAREST = 6;

  // The harness starts in the state the story asks for.
  // svelte-ignore state_referenced_locally
  let open = $state(initiallyOpen);
  // svelte-ignore state_referenced_locally
  let query = $state(initialQuery);
  let picked = $state<string | undefined>(undefined);

  const all = $derived(
    STATIONS.map(([name, metres]): SearchItem & { name: string; metres: number } => ({
      id: name,
      name,
      metres,
      label: userText(name),
      trailing: searchDistance(metres),
      icon: "map.station",
      selected: name === picked,
    })),
  );
  const nearest = $derived(
    [...all].sort((a, b) => a.metres - b.metres).slice(0, NEAREST),
  );
  const matches = $derived(searchText(all, (station) => station.name, query));
</script>

<!-- The browser's back key, a stand-in for the Android back button. -->
<svelte:window
  onkeydown={(event) => {
    if (event.key === "BrowserBack") handleBack();
  }}
/>

<Stack gap="300" align="stretch">
  <SearchTrigger
    label={controlMessages.label.search}
    placeholder={controlMessages.placeholder.search}
    value={picked === undefined ? undefined : userText(picked)}
    onPress={() => (open = true)}
  />
  <span data-testid="value">
    <Text msg={valueMessage(picked ?? "")} role="footnote" tone="secondary" />
  </span>
</Stack>

<SearchOverlay
  bind:open
  label={controlMessages.label.search}
  placeholder={controlMessages.placeholder.search}
  {query}
  onQuery={(next) => (query = next)}
  suggestions={[{ id: "nearest", title: controlMessages.search.nearest, items: nearest }]}
  results={matches.slice(0, LIMIT)}
  more={matches.length > LIMIT ? searchMore(LIMIT, matches.length) : undefined}
  empty={controlMessages.search.empty}
  onPick={(id) => {
    picked = id;
    query = "";
  }}
  onClose={() => (query = "")}
/>
