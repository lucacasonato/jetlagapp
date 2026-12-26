<!--
  The Welcome illustration (view): a made-up city drawn the way the rulebook
  draws its diagrams (04 §2.1.2). Three transit lines with hexagon stations, a
  river, the hider's station in its dashed hiding zone, and a seeker's star
  with the dashed circle of a radar question that just misses it. Decoration
  only: hidden from assistive technology. It fills its box and crops from the
  centre, so it works as a phone banner and as a tall desktop panel.
-->
<script lang="ts">
  const STEP = 32;
  const GRID = Array.from({ length: 15 }, (_, i) => i * STEP - 24);

  /** A flat-top hexagon around (x, y). */
  function hex(x: number, y: number, r: number): string {
    const h = (r * Math.sqrt(3)) / 2;
    return [
      [x - r, y],
      [x - r / 2, y - h],
      [x + r / 2, y - h],
      [x + r, y],
      [x + r / 2, y + h],
      [x - r / 2, y + h],
    ].map(([px, py]) => `${px},${py}`).join(" ");
  }

  /** A five-pointed star around (x, y). */
  function star(x: number, y: number, r: number): string {
    const points: string[] = [];
    for (let i = 0; i < 10; i++) {
      const radius = i % 2 === 0 ? r : r * 0.45;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      points.push(
        `${x + radius * Math.cos(angle)},${y + radius * Math.sin(angle)}`,
      );
    }
    return points.join(" ");
  }

  const LINES = [
    { tone: "amber", d: "M -20 100 H 120 L 200 180 V 300 L 260 360 H 440" },
    { tone: "red", d: "M 300 -20 V 80 L 200 180 L 120 260 V 440" },
    { tone: "blue", d: "M -20 300 H 300 L 360 240 V 140 L 440 60" },
  ] as const;

  const STATIONS: readonly (readonly [number, number])[] = [
    [40, 100],
    [120, 100],
    [200, 240],
    [260, 360],
    [350, 360],
    [300, 30],
    [250, 130],
    [160, 220],
    [120, 340],
    [50, 300],
    [130, 300],
    [360, 180],
  ];
  const INTERCHANGES: readonly (readonly [number, number])[] = [
    [200, 180],
    [200, 300],
  ];
  const HIDER = [300, 300] as const;
  const SEEKER = [200, 240] as const;
</script>

<svg class="map" viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
  <rect class="land" x="-40" y="-40" width="480" height="480" />
  <g class="grid">
    {#each GRID as at (at)}
      <line x1={at} y1="-40" x2={at} y2="440" />
      <line x1="-40" y1={at} x2="440" y2={at} />
    {/each}
  </g>
  <path
    class="river"
    d="M -40 196 C 40 176, 70 236, 150 216 S 260 150, 330 176 S 400 226, 440 206 L 440 236 C 400 256, 350 206, 330 206 S 250 186, 150 246 S 40 206, -40 226 Z"
  />

  <g class="zone">
    <circle cx={HIDER[0]} cy={HIDER[1]} r="58" />
  </g>
  <circle class="radar" cx={SEEKER[0]} cy={SEEKER[1]} r="62" />

  {#each LINES as line (line.tone)}
    <path class="line" data-tone={line.tone} d={line.d} />
  {/each}

  {#each STATIONS as [x, y] (`${x},${y}`)}
    <polygon class="station" points={hex(x, y, 8)} />
  {/each}
  {#each INTERCHANGES as [x, y] (`${x},${y}`)}
    <polygon class="station" points={hex(x, y, 11)} />
  {/each}

  <polygon class="hider" points={hex(HIDER[0], HIDER[1], 13)} />
  <polygon class="seeker" points={star(SEEKER[0], SEEKER[1], 15)} />
</svg>

<style>
  .map {
    display: block;
    inline-size: 100%;
    block-size: 100%;
  }

  .land {
    fill: var(--wp-sys-surface-badge-field);
  }

  .grid line {
    stroke: var(--wp-ref-ink-100);
    stroke-opacity: 0.05;
    stroke-width: 1;
  }

  .river {
    fill: var(--wp-ref-ink-950);
    opacity: 0.7;
  }

  .line {
    fill: none;
    stroke-width: 7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .line[data-tone="amber"] {
    stroke: var(--wp-ref-amber-400);
  }

  .line[data-tone="red"] {
    stroke: var(--wp-ref-red-400);
  }

  .line[data-tone="blue"] {
    stroke: var(--wp-ref-blue-400);
  }

  .station {
    fill: var(--wp-ref-ink-100);
    stroke: var(--wp-sys-surface-badge-field);
    stroke-width: 3;
  }

  .zone circle {
    fill: var(--wp-ref-ink-100);
    fill-opacity: 0.12;
    stroke: var(--wp-ref-ink-100);
    stroke-width: 2.5;
    stroke-dasharray: 7 6;
  }

  .radar {
    fill: var(--wp-ref-blue-300);
    fill-opacity: 0.08;
    stroke: var(--wp-ref-blue-300);
    stroke-width: 2;
    stroke-dasharray: 4 5;
  }

  .hider {
    fill: var(--wp-ref-orange-400);
    stroke: var(--wp-ref-ink-100);
    stroke-width: 3;
  }

  .seeker {
    fill: var(--wp-ref-ink-100);
    stroke: var(--wp-sys-surface-badge-field);
    stroke-width: 2.5;
    stroke-linejoin: round;
  }

  /* The one moment on arrival: the hiding zone settles over the map. */
  .zone {
    transform-box: fill-box;
    transform-origin: center;
    animation: zone-in 700ms var(--wp-motion-easing-emphasized, ease-out) 250ms backwards;
  }

  @keyframes zone-in {
    from {
      opacity: 0;
      transform: scale(1.6);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .zone {
      animation: none;
    }
  }
</style>
