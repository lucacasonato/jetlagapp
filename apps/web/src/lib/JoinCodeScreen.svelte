<!--
  Join with a code (controller): the code can come in the address
  (`/join?code=K7P2QM`) and is only ever entered, never submitted by itself.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import JoinWithCode from "../views/JoinWithCode.svelte";
  import { getAppContext } from "./context.ts";
  import { codeFrom } from "./controllers/join.ts";
  import { problemText } from "./controllers/problem-text.ts";
  import Screen from "./Screen.svelte";

  const { app } = getAppContext();

  // svelte-ignore state_referenced_locally
  let code = $state(codeFrom(page.url.searchParams.get("code")));
  let status = $state<"idle" | "error" | "verifying">("idle");
  let failure = $state.raw<ReturnType<typeof problemText> | undefined>(undefined);

  // Typing again takes the error away.
  // svelte-ignore state_referenced_locally
  let last = code;
  $effect(() => {
    if (code === last) return;
    last = code;
    if (status === "error") status = "idle";
  });

  async function join(entered: string): Promise<void> {
    if (status === "verifying" || entered.length !== 6) return;
    status = "verifying";
    failure = undefined;
    try {
      const room = await app.http.api.invites.accept({ token: entered });
      await goto(`/rooms/${encodeURIComponent(room.id)}`, { replaceState: true });
    } catch (error) {
      failure = problemText(error);
      status = "error";
    }
  }
</script>

<Screen id="joinCode">
  <JoinWithCode bind:code {status} error={failure} onSubmit={(entered) => void join(entered)} />
</Screen>
