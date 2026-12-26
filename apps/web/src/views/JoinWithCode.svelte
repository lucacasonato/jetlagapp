<!--
  Join a room by its code (03 §2.2, H2): six characters the host reads out or
  shows. A view: the controller finds out whether the code works.
-->
<script lang="ts">
  import { Button, Card, CodeInput, Stack, Text, type TextContent } from "@jetlag/ui";

  interface Props {
    code?: string;
    status: "idle" | "error" | "verifying";
    error?: TextContent | undefined;
    onSubmit: (code: string) => void;
  }

  let { code = $bindable(""), status, error, onSubmit }: Props = $props();

  const ready = $derived(code.length === 6);
</script>

<div class="join" data-testid="join-code">
  <Card variant="elevated">
  <Stack gap="400">
    <Text msg={{ key: "games.join.code.intro" }} role="body" as="p" />
    <CodeInput
      label={{ key: "games.join.code.label" }}
      bind:value={code}
      length={6}
      charset="alnum"
      {status}
      {error}
      onComplete={onSubmit}
    />
    <div data-testid="join-submit">
      <Button
        label={{ key: "games.join.code.submit" }}
        size="lg"
        fullWidth
        disabled={!ready}
        loading={status === "verifying"}
        onPress={() => onSubmit(code)}
      />
    </div>
  </Stack>
  </Card>
</div>

<style>
  .join {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 28rem;
    margin-inline: auto;
    padding: var(--wp-space-400);
    padding-block-start: var(--wp-space-600);
  }
</style>
