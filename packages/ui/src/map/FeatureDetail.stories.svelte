<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import FeatureDetail from "./FeatureDetail.svelte";
  import FeatureDetailDemo from "./FeatureDetailDemo.svelte";
  import MapDemo from "./MapDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/FeatureDetail",
    component: FeatureDetail,
    parameters: { status: "beta" },
  });
</script>

<!-- A tapped station: its name, that it is a station, how far it is from the player and the lines that stop there, with their modes. -->
<Story name="Station">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <FeatureDetailDemo {map} kind="station" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A station with a Time Trap on it: what the trap is worth now and how it grows. -->
<Story name="Station with a Time Trap">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <FeatureDetailDemo {map} kind="station" trapped />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A tapped place: its category with the layer's symbol. With the location off, the distance is from the centre of the hiding zone. -->
<Story name="Place">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <FeatureDetailDemo {map} kind="poi" from="zone" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- On the map: tap a station or a place to open its details. A phone opens them in a compact sheet, the web in a card at the top start of the map. A museum's details are open, and the station in the middle of the map is one tap away. -->
<Story name="OnTheMap">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {@const museum = map.scene.pois.features.find((f) => f.properties.category === "museum")!}
        {@const station = map.scene.stations.features[0]!}
        <MapDemo
          {map}
          players={[]}
          also={["pois:museum"]}
          selected={{ kind: "poi", id: museum.properties.id }}
          camera={{ center: station.geometry.coordinates, zoom: 17 }}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
