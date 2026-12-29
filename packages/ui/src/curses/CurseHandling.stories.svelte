<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import CurseHandling from "./CurseHandling.svelte";
  import HandlingDemo from "./HandlingDemo.svelte";

  const { Story } = defineMeta({
    title: "Curses/CurseHandling",
    component: CurseHandling,
    parameters: { status: "beta" },
  });
</script>

<!-- A curse that clears with a photo. Mark curse cleared stays off, and says why, until a photo is added and its upload is done. -->
<Story name="Gate with photo">
  {#snippet template()}
    <HandlingDemo scenario="gate" />
  {/snippet}
</Story>

<!-- A curse that asks the seekers to stay first. The claim waits for the stay to start and to end. -->
<Story name="Dwell">
  {#snippet template()}
    <HandlingDemo scenario="dwell" />
  {/snippet}
</Story>

<!-- The claim is sent: nothing more to do until the hider answers. -->
<Story name="Claimed">
  {#snippet template()}
    <HandlingDemo scenario="claimed" />
  {/snippet}
</Story>

<!-- Hangman: log each lost game. After the last allowed loss the curse clears when the wait ends. -->
<Story name="Hangman">
  {#snippet template()}
    <HandlingDemo scenario="hangman" />
  {/snippet}
</Story>

<!-- The next question has to meet a condition, and a photo shows it. -->
<Story name="Constraint with photo">
  {#snippet template()}
    <HandlingDemo scenario="constraint" />
  {/snippet}
</Story>

<!-- The same constraint with no evidence: declare it done. -->
<Story name="Constraint">
  {#snippet template()}
    <HandlingDemo scenario="constraintNote" />
  {/snippet}
</Story>

<!-- A failure that gives the hider time. Reporting it is a hold. -->
<Story name="Watch report">
  {#snippet template()}
    <HandlingDemo scenario="watch" />
  {/snippet}
</Story>

<!-- Jammed Door: name a doorway and start its wait. -->
<Story name="Doorways">
  {#snippet template()}
    <HandlingDemo scenario="doorways" />
  {/snippet}
</Story>

<!-- Spotty Memory: two rolls owed, and the mapping can still be changed. A category goes on one face only. -->
<Story name="Spotty Memory">
  {#snippet template()}
    <HandlingDemo scenario="spotty" />
  {/snippet}
</Story>

<!-- A thing the seekers do once and report. -->
<Story name="Forced action">
  {#snippet template()}
    <HandlingDemo scenario="forced" />
  {/snippet}
</Story>

<!-- The server turned the claim down. -->
<Story name="Refused">
  {#snippet template()}
    <HandlingDemo scenario="refused" />
  {/snippet}
</Story>

<!-- The claim was sent and has not been delivered yet. -->
<Story name="Not delivered">
  {#snippet template()}
    <HandlingDemo scenario="notDelivered" />
  {/snippet}
</Story>

<!-- No connection: a picked photo waits in the queue. -->
<Story name="Offline">
  {#snippet template()}
    <HandlingDemo scenario="gate" offline />
  {/snippet}
</Story>
