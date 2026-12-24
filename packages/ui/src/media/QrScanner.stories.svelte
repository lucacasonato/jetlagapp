<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import QrDemo from "./QrDemo.svelte";
  import QrScanner from "./QrScanner.svelte";

  const { Story } = defineMeta({
    title: "Media/QrScanner",
    component: QrScanner,
    parameters: { status: "beta" },
  });
</script>

<!-- Before the camera is asked for. Allowing it finds a code. -->
<Story name="Permission needed">
  {#snippet template()}
    <QrDemo outcome="code" />
  {/snippet}
</Story>

<!-- Scanning, with a torch. The visual baseline. -->
<Story name="Scanning">
  {#snippet template()}
    <QrDemo outcome="scanning" autoStart torch />
  {/snippet}
</Story>

<!-- The camera is blocked. -->
<Story name="Camera blocked">
  {#snippet template()}
    <QrDemo outcome="denied" autoStart />
  {/snippet}
</Story>

<!-- No camera or no way to read codes: only the manual entry is left. -->
<Story name="Not supported">
  {#snippet template()}
    <QrDemo outcome="unsupported" autoStart />
  {/snippet}
</Story>

<!-- A native scanner: no preview, the system screen does the scanning. -->
<Story name="Native">
  {#snippet template()}
    <QrDemo outcome="code" kind="native" />
  {/snippet}
</Story>
