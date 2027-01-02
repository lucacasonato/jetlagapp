<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import MapDemo from "./MapDemo.svelte";
  import LargeGameDemo from "./LargeGameDemo.svelte";
  import MapShellDemo from "./MapShellDemo.svelte";
  import { storyCameras } from "../storydata-map.ts";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/MapView",
    component: MapDemo,
    parameters: { status: "beta" },
  });
</script>

<!-- Monaco from the pinned fixture map: the basemap in the theme's colours, then stations, transit lines and the dimmed outside of the game border. Players are a seeker's team and the other seekers. -->
<Story name="Default">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The hider's view. Its own hiding zone is drawn dashed in orange, and the seekers are shown by how old their locations are. A seeker's client never gets the zone. -->
<Story name="HiderView">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} view="hider" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Elimination marks: ruled-out stations are hollow and grey, the ones still possible are solid, one is picked, one is a time trap and one is the station of a revealed zone. -->
<Story name="StationStates">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} elimination legendOpen />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Players at every age. Move the clock on and watch Tobias go from live to old, and Mira from old to a hollow mark at her last place. -->
<Story name="PlayerAges">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo
          {map}
          scrub
          camera={storyCameras.players(map)}
          without={["stations", "transitLines"]}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Places, as the questions define them: museums, parks, hospitals and the rest. Off by default, on here. -->
<Story name="Places">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo
          {map}
          legendOpen
          also={["pois:museum", "pois:park", "pois:hospital", "pois:library", "pois:movie_theater", "pois:foreign_consulate", "pois:post_office"]}
          camera={storyCameras.places(map, ["museum", "park", "hospital", "library"])}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The administrative divisions of the map version, one dash pattern per level, with their names. -->
<Story name="Divisions">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo
          {map}
          legendOpen
          also={["adminDivisions:1", "adminDivisions:2", "adminDivisions:3"]}
          without={["stations"]}
          camera={storyCameras.centre(map, 14)}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A map version with no basemap file: the game layers on the ground colour. -->
<Story name="NoBasemap">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} basemap={false} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- No connection and no downloaded pack: the cached tiles only, and a notice says so. -->
<Story name="OfflineNoPack">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} source="offlineNoPack" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Thousands of stations, a dozen players and zones on the Japan-sized synthetic map. The button pans and zooms for five seconds and reports the frame rate: run it on the phones (spike S1). -->
<Story name="LargeGame">
  {#snippet template()}
    <LargeGameDemo />
  {/snippet}
</Story>

<!-- The Map tab in the game's tabs. The game area is framed in the part of the map nothing covers: under the chip and the button, beside the control column, above the scale bar and the credits, with the same margin all round. -->
<Story name="InTheShell">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapShellDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- iOS with the shell's native tab bar: the map runs on under the floating bar to the bottom edge, and the scale bar and the credits sit above the bar. -->
<Story name="UnderNativeTabBar">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapShellDemo {map} chrome="native" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
