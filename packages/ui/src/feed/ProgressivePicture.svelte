<!--
  A picture that arrives in two steps (03 §9.6): a small one at once, drawn
  blurred, and the sharp one that fades in over it when it has loaded. The
  small one is the 320 px preview the server makes first, so the bubble is
  never blank and never stays as coarse as that preview: on a screen at 3x it
  is a quarter of the pixels the bubble covers. Where only one is given it is
  drawn as it is. `data-state` says which step is on screen: `placeholder`,
  `loading` (the sharp one is on its way), `preview` or `sharp`.

  A `preview` is a picture that only is the server's small preview, with the
  sharp one still to be made: it stays blurred, whichever layer it is, so a
  coarse picture is never taken for the real one.

  The placeholder is decoration: the picture's text belongs to the sharp one,
  or to the placeholder while it is alone.
-->
<script lang="ts">
  interface Props {
    /** The sharp picture. */
    src?: string | undefined;
    /** The small one, drawn blurred behind `src`. */
    placeholder?: string | undefined;
    /** What the picture shows, already resolved. */
    alt: string;
    /** What is drawn is only the small preview: keep it blurred. */
    preview?: boolean | undefined;
  }

  const { src, placeholder, alt, preview = false }: Props = $props();

  // The address that has loaded, so that a new `src` fades in again.
  let loaded = $state<string | undefined>();
  let image = $state<HTMLImageElement | undefined>();

  const sharp = $derived(src !== undefined && loaded === src);
  const blurred = $derived(
    preview || (placeholder !== undefined && placeholder !== src && !sharp),
  );
  const stage = $derived(
    preview
      ? "preview"
      : sharp || (src !== undefined && placeholder === undefined)
      ? "sharp"
      : src === undefined
      ? "placeholder"
      : "loading",
  );

  // A picture from this device can have loaded before the handler was set.
  $effect(() => {
    if (image !== undefined && src !== undefined && image.complete && image.naturalWidth > 0) {
      loaded = src;
    }
  });
</script>

<span class="picture" data-state={stage}>
  {#if placeholder !== undefined && (src === undefined || placeholder !== src)}
    <img
      class={["layer", "small", blurred && "blurred"]}
      src={placeholder}
      alt={src === undefined ? alt : ""}
      aria-hidden={src === undefined ? undefined : "true"}
      draggable="false"
    />
  {/if}
  {#if src !== undefined}
    <img
      bind:this={image}
      class={["layer", "large", (sharp || placeholder === undefined) && "shown", preview && "blurred"]}
      {src}
      {alt}
      draggable="false"
      onload={() => (loaded = src)}
    />
  {/if}
</span>

<style>
  .picture {
    position: relative;
    display: block;
    inline-size: 100%;
    block-size: 100%;
    overflow: hidden;
  }

  .layer {
    position: absolute;
    inset: 0;
    display: block;
    inline-size: 100%;
    block-size: 100%;
    object-fit: cover;
  }

  /* Blurred, and scaled so that the blur's soft edge is outside the cell. */
  .small {
    transform: scale(1.06);
  }

  .blurred {
    filter: blur(0.75rem);
  }

  .large.blurred {
    transform: scale(1.06);
  }

  .large {
    opacity: 0;
    transition: opacity var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .large.shown {
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .large {
      transition: none;
    }
  }
</style>
