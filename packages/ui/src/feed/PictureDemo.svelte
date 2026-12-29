<!--
  Story harness for the picture of a bubble (03 §9.6). A picture arrives in
  two steps: the small preview first, blurred, and the sharp file when it
  has loaded, which fades in over it. "Load" gives the bubble the sharp
  file, as the app does when the larger size has arrived. With `preview` the
  server has only its small preview (the worker has not finished): it stays
  blurred, with a processing badge. With `failed` the worker gave up, and the
  failure is in the middle with its retry.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { userText } from "../msg.ts";
  import { storyAuthors, storyMedia } from "../storydata-feed.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import type { MediaThumb, UploadInfo } from "./feed.ts";
  import MediaMessage from "./MediaMessage.svelte";

  interface Props {
    /** The server has only its small preview, and the worker is at it. */
    preview?: boolean;
    /** The worker gave up. */
    failed?: boolean;
  }

  const { preview = false, failed = false }: Props = $props();

  const start = storyClockStart().add({ hours: 1 });
  const [, ana] = storyAuthors();
  const [small, sharp] = storyMedia(2);

  // svelte-ignore state_referenced_locally
  let loaded = $state(false);
  let retried = $state(0);

  const upload: UploadInfo | undefined = $derived(
    failed ? { state: "failed" } : preview ? { state: "processing" } : undefined,
  );
  const thumb: MediaThumb = $derived({
    kind: "image",
    alt: small!.alt,
    width: small!.width,
    height: small!.height,
    id: "picture",
    // The small preview is what is there first; the sharp file is the large
    // size once it has loaded.
    ...(loaded ? { src: sharp!.src } : preview ? { src: small!.src } : {}),
    placeholder: small!.src,
    ...(preview ? { preview: true } : {}),
    ...(upload === undefined ? {} : { upload }),
  });
</script>

<ClockStage {start} scrub={false}>
  <Stack gap="300">
    <MediaMessage
      author={ana!}
      sentAt={start.subtract({ minutes: 2 })}
      media={[thumb]}
      onOpen={() => {}}
      onRetryUpload={() => (retried += 1)}
    />
    {#if !preview && !failed}
      <Button label={userText("Load the sharp picture")} variant="secondary" disabled={loaded} onPress={() => (loaded = true)} />
    {/if}
    {#if failed}
      <span data-testid="retried" data-count={retried}></span>
    {/if}
  </Stack>
</ClockStage>
