<!--
  Story stand-in for DeliveryStatus (DS-07): the urgent block of a queued
  answer or question, reduced to a banner.
-->
<script lang="ts">
  import Banner from "../feedback/Banner.svelte";

  interface Props {
    urgent?: boolean;
  }

  const { urgent = false }: Props = $props();
</script>

<Banner
  tone={urgent ? "danger" : "warning"}
  title={{ key: urgent ? "ask.stamp.answerQueued" : "ask.stamp.queued" }}
  body={{ key: "ask.note.queued" }}
  {urgent}
/>
