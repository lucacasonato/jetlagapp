<!--
  Story harness: the details card of a station with lines, or of a place,
  from the fixture map, with a distance from a point near it.
-->
<script lang="ts">
  import { featureDetails } from "@jetlag/map";
  import type { StoryMap } from "../storydata-map.ts";
  import FeatureDetail from "./FeatureDetail.svelte";

  interface Props {
    map: StoryMap;
    kind: "station" | "poi";
    from?: "you" | "zone";
    /** A Time Trap sits on the station. */
    trapped?: boolean;
  }

  const { map, kind, from = "you", trapped = false }: Props = $props();

  const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
  const trap = $derived(
    trapped && kind === "station"
      ? { value: minutes(18), step: minutes(6), interval: minutes(30) }
      : undefined,
  );

  const id = $derived(
    kind === "station"
      ? map.scene.stations.features.find((f) =>
        (map.scene.stationLines.get(f.properties.id) ?? []).length > 1
      )?.properties.id
      : map.scene.pois.features.find((f) => f.properties.category === "museum" && f.properties.name !== "")
        ?.properties.id,
  );
  let closed = $state(false);
  const details = $derived.by(() => {
    if (id === undefined || closed) return undefined;
    const base = featureDetails(map.scene, { kind, id });
    if (base === undefined) return undefined;
    const [lon, lat] = base.position;
    return featureDetails(map.scene, { kind, id }, { from, position: [lon + 0.004, lat - 0.003] });
  });
</script>

<FeatureDetail {details} {trap} placement="inline" onClose={() => (closed = true)} />
