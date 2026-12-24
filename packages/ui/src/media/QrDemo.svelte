<!--
  Story harness for QrScanner. The gallery has no camera, so the source is a
  stand-in with a chosen outcome: it finds a code, is blocked, cannot scan, or
  keeps scanning. The result and the manual entry are shown as text.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import QrScanner from "./QrScanner.svelte";
  import { QrError, type QrSource } from "./qr.ts";

  interface Props {
    outcome: "code" | "denied" | "unsupported" | "scanning" | "cancelled";
    kind?: "camera" | "native";
    torch?: boolean;
    autoStart?: boolean;
  }

  const { outcome, kind = "camera", torch = false, autoStart = false }: Props = $props();

  let result = $state("none");
  let manual = $state(0);
  let torchOn = $state(false);

  const source = $derived<QrSource>({
    kind,
    scan({ signal, onReady }) {
      onReady?.({ torch });
      if (outcome === "scanning") {
        return new Promise((resolve) => signal.addEventListener("abort", () => resolve(null)));
      }
      if (outcome === "code") return Promise.resolve("JL-4821");
      if (outcome === "cancelled") return Promise.resolve(null);
      return Promise.reject(new QrError(outcome));
    },
    setTorch: (on) => Promise.resolve(on),
  });
</script>

<Stack gap="200">
  <QrScanner
    {source}
    {autoStart}
    bind:torch={torchOn}
    onResult={(text) => (result = text)}
    onManual={() => (manual += 1)}
  />
  <span data-testid="result"><Text msg={value(result)} /></span>
  <span data-testid="manual"><Text msg={value(String(manual))} numeric /></span>
  <span data-testid="torch"><Text msg={value(torchOn ? "on" : "off")} /></span>
</Stack>
