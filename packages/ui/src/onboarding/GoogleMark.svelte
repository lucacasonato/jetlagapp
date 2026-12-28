<!--
  Google's "G", exactly as published (`marks/google-g.svg`, see
  `marks/SOURCES.md`). It is inlined, not loaded as an image, because the
  artwork uses `foreignObject` for its gradient and Safari does not draw that
  inside an `<img>`. The only change to the file's text is that its element
  ids get a suffix that is unique to this instance, so two buttons on one page
  do not share them. Decoration: the button is named by its text.
-->
<script lang="ts">
  import raw from "./marks/google-g.svg?raw";

  const uid = $props.id();
  // The ids in the published file all end in the same Figma node suffix.
  const svg = $derived(raw.replaceAll("_1298_12516", `_${uid}`));
</script>

<span class="g" aria-hidden="true">{@html svg}</span>

<style>
  .g {
    display: inline-flex;
    inline-size: 100%;
    block-size: 100%;
  }

  .g > :global(svg) {
    inline-size: 100%;
    block-size: 100%;
  }
</style>
