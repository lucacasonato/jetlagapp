<!--
  The base map (04 §5.7): a MapLibre canvas with the basemap in the palette of
  the theme, then the game's layers. Stations, places, players, hiding zones,
  administrative divisions, transit lines and the game border are layers of
  one GL surface (`@jetlag/map`), not an element each, so a map with thousands
  of markers stays smooth. What the viewer may see is decided before the data
  gets here: the map draws what it is given (D6).

  The theme follows the surrounding provider, light, dark or sunlight, and the
  basemap and the markers change with it. Reduced motion turns the camera
  moves into jumps. The canvas is a labelled, keyboard-operable region (arrow
  keys pan, plus and minus zoom); a screen reader gets the same information
  from a `MapSummary` that the screen places next to it and names in
  `describedBy`.

  Players show when their location was taken: a live fix is solid, an old one
  shows its age, an older one is faded with a dashed ring, and the oldest is
  a hollow mark at the last known place with the time it was seen. Seekers are
  discs and the hider a rounded square, so the two read apart without colour.
  Players need a clock: the `ClockProvider`'s, or `now`.

  Questions are drawn by their lines and markers (`questions`: a dashed radius
  or dividing line, a star where the seekers asked, features); no side is
  filled. What the answers rule out is one hatched, hue-free shape
  (`eliminated`, from `excludedArea`), the same look as outside the border,
  and the area that is still possible has no overlay. `candidates` is the edge
  of what is still possible. What the viewer may see is decided before the data gets here:
  a hider's own position comes only inside a `HiderPrivate` overlay (D6).

  A scale bar (`MapScaleBar`) sits at the bottom start, above the credits, on
  every map that is not switched off with `scaleBar`.

  `clearOverlays`: the game area is framed in the part of the map that
  nothing covers. The view measures what is over it (every element marked
  `data-map-overlay` in the nearest `data-map-frame`, or in the view), keeps
  MapLibre's padding on the rest, and a fit adds only `FIT_MARGIN` around the
  area. While the person leaves the camera alone, a change of the overlays or
  of the size frames the area again.

  In a screen that runs on under a floating tab bar (`--wp-under-bar`, iOS),
  the overlays at the bottom sit above the bar.

  `children` are drawn over the map: controls, legend and credits.
-->
<script lang="ts">
  import "@jetlag/map/maplibre.css";
  import type { Snippet } from "svelte";
  import { untrack } from "svelte";
  import {
    type BasemapSource,
    type CameraState,
    type CameraTarget,
    FIT_MARGIN,
    FIT_PADDING,
    type MapHit,
    type MapLayerId,
    type MapScene,
    MapSurface,
    type MultiPoly,
    overlayData,
    type PaddingSides,
    type PointRef,
    playerData,
    type Position,
    type QuestionOverlay,
    type StalenessTier,
    type StationState,
    zoneData,
    type ZoneInput,
  } from "@jetlag/map";
  import Banner from "../feedback/Banner.svelte";
  import Spinner from "../display/Spinner.svelte";
  import { getClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";
  import { setMapViewContext } from "./map-context.ts";
  import MapScaleBar from "./MapScaleBar.svelte";
  import { NO_INSETS, overlayInsets, sameInsets } from "./overlay-insets.ts";
  import {
    type MapHandle,
    type MapPlayer,
    type MapSource,
    type MapState,
    mapTheme,
    measuredAt,
    playerInitial,
  } from "./map.ts";

  interface Props {
    scene: MapScene;
    /** The basemap archive. Without one only the game's layers show. */
    basemap?: BasemapSource | null | undefined;
    /** Where the basemap comes from. Offline without a pack warns. */
    source?: MapSource;
    visible: ReadonlySet<MapLayerId>;
    players?: readonly MapPlayer[];
    zones?: readonly ZoneInput[];
    /** Question geometry. A result holds only what the viewer may see (D6). */
    questions?: readonly QuestionOverlay[];
    /** What the answers rule out, as one shape (`excludedArea`), hatched. */
    eliminated?: MultiPoly | undefined;
    /** The edge of the area that is still possible. */
    candidates?: MultiPoly | undefined;
    stationStates?: ReadonlyMap<string, StationState> | undefined;
    /** Where the camera goes. Default: the whole game area. */
    camera?: CameraTarget | undefined;
    /** Gestures and keyboard. Off for a picture of the map. */
    interactive?: boolean;
    /** The time the age of a fix is measured against. Default: the clock. */
    now?: Temporal.Instant | undefined;
    /** The name of the map for assistive technology. */
    label?: TextContent | undefined;
    /** Id of the element that describes the map (a `MapSummary`). */
    describedBy?: string | undefined;
    handle?: MapHandle | undefined;
    /** The scale bar at the bottom start (follows the game's units). */
    scaleBar?: boolean;
    /** Frame the game area clear of the overlays over the map (see above). */
    clearOverlays?: boolean;
    onCamera?: ((camera: CameraState) => void) | undefined;
    onTap?: ((hit: MapHit, at: Position) => void) | undefined;
    /** The person moved the map themselves (so following should stop). */
    onGesture?: (() => void) | undefined;
    /**
     * The station or place whose details are open: it keeps a ring. The one
     * under the mouse gets the same ring and a pointer cursor (no touch).
     */
    selected?: PointRef | undefined;
    onState?: ((state: MapState) => void) | undefined;
    children?: Snippet | undefined;
  }

  let {
    scene,
    basemap = null,
    source = "online",
    visible,
    players = [],
    zones = [],
    questions = [],
    eliminated,
    candidates,
    stationStates,
    camera,
    interactive = true,
    now,
    label,
    describedBy,
    handle = $bindable(),
    scaleBar = true,
    clearOverlays = false,
    onCamera,
    onTap,
    onGesture,
    selected,
    onState,
    children,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();
  const clock = getClockContext();

  let host = $state<HTMLDivElement>();
  let root = $state<HTMLDivElement>();
  /** What the overlays cover, and the size of the view they were measured in. */
  let layout = $state<{ insets: PaddingSides; width: number; height: number }>({
    insets: NO_INSETS,
    width: 0,
    height: 0,
  });
  /** The last fit, while the person leaves the camera alone. */
  let framed: CameraTarget | undefined;
  const fitPadding = $derived(clearOverlays ? FIT_MARGIN : FIT_PADDING);
  let surface = $state<MapSurface>();
  let phase = $state<MapState>("loading");
  let basemapFailed = $state(false);
  let tilesLoading = $state(true);
  let settled = $state(false);
  /** The station or place under the mouse, for tests and reports. */
  let hovered = $state<PointRef>();
  /** How many stations and places are on screen, once the map settles. */
  let drawn = $state<{ stations: number; pois: number }>();
  let live = $state<CameraState>();

  let systemDark = $state(false);
  let systemReduced = $state(false);
  $effect(() => {
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    systemDark = dark.matches;
    systemReduced = reduced.matches;
    const onDark = (event: MediaQueryListEvent): void => {
      systemDark = event.matches;
    };
    const onReduced = (event: MediaQueryListEvent): void => {
      systemReduced = event.matches;
    };
    dark.addEventListener("change", onDark);
    reduced.addEventListener("change", onReduced);
    return () => {
      dark.removeEventListener("change", onDark);
      reduced.removeEventListener("change", onReduced);
    };
  });

  setMapViewContext({
    get surface() {
      return surface;
    },
    get scene() {
      return scene;
    },
    setBottomInset: (pixels, crowded) => {
      bottomInset = pixels;
      bottomCrowded = crowded;
    },
    get bottomCrowded() {
      return bottomCrowded;
    },
  });
  let bottomInset = $state(0);
  let bottomCrowded = $state(false);

  const drawTheme = $derived(mapTheme(theme.theme, systemDark));
  const reducedMotion = $derived(
    theme.motion === "reduced" || (theme.motion === "system" && systemReduced),
  );
  const language = $derived(theme.locale.split("-")[0] ?? "en");
  const instant = $derived(measuredAt(now, clock?.now(), players));

  function setState(next: MapState): void {
    phase = next;
    onState?.(next);
  }

  // One surface for the life of the component. Everything it needs at the
  // start is read without tracking; later changes go through the effects below.
  $effect(() => {
    const element = host;
    if (element === undefined) return;
    let cancelled = false;
    let created: MapSurface | undefined;
    const start = untrack(() => ({
      theme: drawTheme,
      basemap,
      lang: language,
      visible,
      camera: camera ?? { bounds: scene.bbox, padding: fitPadding },
      insets: clearOverlays ? layout.insets : undefined,
      interactive,
      reducedMotion,
      labels: { map: messages.resolve(label ?? { key: "maps.view.label" }) },
    }));
    framed = "bounds" in start.camera ? start.camera : undefined;
    MapSurface.create({
      container: element,
      ...start,
      basemap: start.basemap ?? null,
      onCamera: (next) => {
        live = next;
        onCamera?.(next);
      },
      onTap: (hit, at) => onTap?.(hit, at),
      onGesture: () => {
        framed = undefined;
        onGesture?.();
      },
      onHover: (point) => {
        hovered = point;
      },
      onLoading: (loading) => {
        tilesLoading = loading;
      },
      onSettled: (now) => {
        settled = now;
        if (now && created !== undefined) {
          drawn = {
            stations: created.drawnCount("stations"),
            pois: created.drawnCount("pois"),
          };
        }
      },
      onError: (error) => {
        // A tile or the archive failed: the game layers stay usable.
        if (start.basemap !== null) basemapFailed = true;
        console.warn(error.message);
      },
    }).then((made) => {
      if (cancelled) {
        made.destroy();
        return;
      }
      created = made;
      surface = made;
      setState("ready");
    }).catch((error: unknown) => {
      if (cancelled) return;
      console.warn(error instanceof Error ? error.message : String(error));
      setState("error");
    });
    return () => {
      cancelled = true;
      created?.destroy();
      surface = undefined;
      handle = undefined;
    };
  });

  $effect(() => {
    const target = surface;
    if (target === undefined) return;
    void target.setStyle({
      theme: drawTheme,
      basemap: basemap ?? null,
      lang: language,
    }).then(() => {
      basemapFailed = false;
    });
  });

  $effect(() => {
    surface?.setScene(scene);
  });

  $effect(() => {
    surface?.setVisible(visible);
  });

  $effect(() => {
    surface?.setSelected(selected);
  });

  $effect(() => {
    surface?.setStationStates(stationStates ?? new Map());
  });

  /** The chip text of an old fix, from the age and the time it is measured at. */
  function ageText(now: Temporal.Instant, tier: StalenessTier, age: Temporal.Duration): string {
    if (tier === "lost") {
      return messages.resolve({ key: "maps.player.lastSeen", params: { at: now.subtract(age) } });
    }
    const seconds = age.total({ unit: "second" });
    return messages.resolve(
      seconds < 60
        ? { key: "maps.player.age.seconds", params: { age } }
        : { key: "maps.player.age.minutes", params: { age } },
    );
  }

  $effect(() => {
    const target = surface;
    const at = instant;
    if (target === undefined || at === undefined) return;
    target.setPlayers(playerData(
      players.map((p) => ({
        id: p.id,
        role: p.role,
        group: p.group,
        initial: playerInitial(p.name),
        position: p.position,
        heading: p.heading,
        accuracyM: p.accuracyM,
        fixAt: p.fixAt,
      })),
      { now: at, ageLabel: (tier, age) => ageText(at, tier, age) },
    ));
  });

  $effect(() => {
    surface?.setZones(zoneData(
      zones,
      (z) => messages.resolve({ key: "maps.zone.radius", params: { radius: { metres: z.radiusM } } }),
    ));
  });

  $effect(() => {
    surface?.setQuestions(overlayData(
      questions,
      (label) => messages.resolve({ key: `maps.diagram.label.${label}` }),
      (at) => messages.resolve({ key: "maps.diagram.askedAt", params: { time: at } }),
    ));
  });

  $effect(() => {
    surface?.setEliminated(eliminated ?? []);
  });

  $effect(() => {
    surface?.setCandidates(candidates ?? []);
  });

  let lastCamera: CameraTarget | undefined = untrack(() => camera);
  $effect(() => {
    const target = camera;
    if (surface === undefined || target === undefined || target === lastCamera) return;
    lastCamera = target;
    move(surface, target);
  });

  function move(target: MapSurface, to: CameraTarget, animate = true): void {
    framed = "bounds" in to ? to : undefined;
    target.moveTo(to, animate);
  }

  // What covers the map: measured when an overlay comes, goes or changes size,
  // and when the view does (at most once a frame).
  $effect(() => {
    const view = root;
    if (!clearOverlays || view === undefined) return;
    const scope = view.closest("[data-map-frame]") ?? view;
    let frame = 0;
    const measure = (): void => {
      frame = 0;
      const box = view.getBoundingClientRect();
      const boxes = [...scope.querySelectorAll("[data-map-overlay]")]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      const next = {
        insets: overlayInsets(box, boxes),
        width: Math.round(box.width),
        height: Math.round(box.height),
      };
      const now = untrack(() => layout);
      if (!sameInsets(next.insets, now.insets) || next.width !== now.width || next.height !== now.height) {
        layout = next;
      }
    };
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    const sizes = new ResizeObserver(schedule);
    sizes.observe(view);
    let watched = new Set<Element>();
    const scan = (): void => {
      const now = new Set(scope.querySelectorAll("[data-map-overlay]"));
      for (const e of watched) if (!now.has(e)) sizes.unobserve(e);
      for (const e of now) if (!watched.has(e)) sizes.observe(e);
      watched = now;
      schedule();
    };
    const overlay = (node: Node): boolean =>
      node instanceof Element && (node.matches("[data-map-overlay]") || node.querySelector("[data-map-overlay]") !== null);
    const tree = new MutationObserver((records) => {
      if (records.some((r) => [...r.addedNodes, ...r.removedNodes].some(overlay))) scan();
    });
    tree.observe(scope, { childList: true, subtree: true });
    scan();
    measure();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      tree.disconnect();
    };
  });

  // The padding follows the overlays. A framed area is framed again.
  $effect(() => {
    const target = surface;
    const next = layout;
    if (target === undefined || !clearOverlays) return;
    untrack(() => {
      target.setInsets(next.insets);
      if (framed !== undefined) target.moveTo(framed, false);
    });
  });

  /** Left, top, right and bottom of a box in the view, for tests. */
  const boxText = (b: { left: number; top: number; right: number; bottom: number }): string =>
    [b.left, b.top, b.right, b.bottom].map((n) => n.toFixed(1)).join(" ");
  const areaBox = $derived.by(() => {
    void live;
    if (!clearOverlays || surface === undefined) return undefined;
    const [w, s, e, n] = scene.bbox;
    const a = surface.project([w, n]);
    const b = surface.project([e, s]);
    return boxText({ left: a.x, top: a.y, right: b.x, bottom: b.y });
  });
  const freeBox = $derived(
    clearOverlays && layout.width > 0
      ? boxText({
        left: layout.insets.left,
        top: layout.insets.top,
        right: layout.width - layout.insets.right,
        bottom: layout.height - layout.insets.bottom,
      })
      : undefined,
  );

  $effect(() => {
    const made = surface;
    if (made === undefined) return;
    handle = {
      zoomIn: () => made.zoomBy(1),
      zoomOut: () => made.zoomBy(-1),
      resetNorth: () => made.resetNorth(),
      fit: () => move(made, { bounds: scene.bbox, padding: fitPadding }),
      moveTo: (target, animate) => move(made, target, animate),
      camera: () => made.camera(),
      idle: () => made.idle(),
      benchmark: (durationMs) => made.benchmark(scene.bbox, durationMs),
    };
  });

  $effect(() => {
    if (surface === undefined) return;
    const canvas = host?.querySelector("canvas");
    if (canvas === null || canvas === undefined) return;
    if (describedBy === undefined) canvas.removeAttribute("aria-describedby");
    else canvas.setAttribute("aria-describedby", describedBy);
    if (!interactive) {
      // A picture of the map: the text next to it says what it shows, and the
      // canvas has nothing to operate.
      canvas.setAttribute("aria-hidden", "true");
      canvas.setAttribute("tabindex", "-1");
    }
  });

  const waiting = $derived(phase === "loading" || (phase === "ready" && tilesLoading && !basemapFailed));
</script>

<div
  class="view"
  bind:this={root}
  data-map-state={phase}
  data-tiles={tilesLoading ? "loading" : "idle"}
  data-settled={settled}
  data-hovered={hovered === undefined ? undefined : `${hovered.kind}:${hovered.id}`}
  data-selected={selected === undefined ? undefined : `${selected.kind}:${selected.id}`}
  data-stations-drawn={drawn?.stations}
  data-pois-drawn={drawn?.pois}
  data-source={source}
  data-theme-drawn={drawTheme}
  data-zoom={live === undefined ? undefined : live.zoom.toFixed(2)}
  data-bearing={live === undefined ? undefined : live.bearing.toFixed(1)}
  data-area-box={areaBox}
  data-free-box={freeBox}
  style:--map-overlay-bottom={bottomInset > 0 ? bottomInset : undefined}
>
  <div class="canvas" bind:this={host}></div>

  <div class="notices">
    {#if basemapFailed}
      <Banner
        tone="warning"
        title={{ key: "maps.view.basemapError.title" }}
        body={{ key: "maps.view.basemapError.body" }}
      />
    {:else if source === "offlineNoPack"}
      <Banner
        tone="info"
        title={{ key: "maps.view.offlineNoPack.title" }}
        body={{ key: "maps.view.offlineNoPack.body" }}
      />
    {/if}
  </div>

  {#if waiting}
    <div class="loading">
      <Spinner size="md" label={{ key: "maps.view.loading" }} />
    </div>
  {/if}

  {#if scaleBar}
    <div class="scalebar" data-map-overlay><MapScaleBar /></div>
  {/if}

  {#if children !== undefined}
    {@render children()}
  {/if}
</div>

<style>
  .view {
    position: relative;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 12rem;
    overflow: hidden;
    background: var(--wp-map-base-land);
    isolation: isolate;
    /* What covers the bottom of the map: the annotation bar, or a floating
       tab bar the map runs on under. The bottom overlays sit above it. */
    --map-bottom: max(var(--map-overlay-bottom, 0) * 1px, var(--wp-under-bar, 0px));
  }

  .canvas {
    position: absolute;
    inset: 0;
  }

  /* MapLibre draws its own focus outline on the canvas; ours replaces it. */
  .canvas :global(.maplibregl-canvas:focus-visible) {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(-1 * var(--wp-focus-width));
  }

  .canvas :global(.maplibregl-canvas:focus:not(:focus-visible)) {
    outline: none;
  }

  .notices {
    position: absolute;
    inset-block-start: var(--wp-space-200);
    inset-inline: var(--wp-space-200);
    z-index: 1;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  .notices :global(.banner) {
    pointer-events: auto;
    max-inline-size: 28rem;
    box-shadow: var(--wp-elevation-2-shadow);
  }

  /* Top centre: clear of the controls at the corners and of anything at the
     bottom (the annotation bar, a status sheet). */
  .loading {
    position: absolute;
    inset-block-start: var(--wp-space-300);
    inset-inline: 0;
    z-index: 1;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  /* Bottom start, level with the credit's text and just above it (the credits
     are a child, so this follows them when they are there). The legend, the
     controls and the status chip sit higher or at the other side. */
  .scalebar {
    position: absolute;
    inset-block-end: calc(var(--map-bottom, 0px) + var(--wp-space-100));
    inset-inline-start: var(--wp-space-100);
    z-index: 1;
    max-inline-size: calc(100% - 2 * var(--wp-space-100));
    pointer-events: none;
  }

  .view:has(:global(.credits[data-placement="overlay"])) .scalebar {
    inset-block-end: calc(var(--map-bottom, 0px) + var(--wp-space-100) + var(--wp-size-icon-md) + 2 * var(--wp-space-050));
  }

  /* Under a notice when there is one. */
  .notices:has(:global(.banner)) ~ .loading {
    inset-block-start: calc(var(--wp-space-300) + 5.5rem);
  }

  .loading :global(.spinner) {
    padding: var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-2-shadow);
  }
</style>
