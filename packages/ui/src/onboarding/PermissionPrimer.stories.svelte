<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import PermissionPrimer from "./PermissionPrimer.svelte";
  import { PRIMER_KINDS } from "./primer.ts";

  const { Story } = defineMeta({
    title: "Onboarding/PermissionPrimer",
    component: PermissionPrimer,
    parameters: { status: "beta" },
    args: { kind: "locationWhileUsing", platform: "ios", state: "notAsked", onContinue: () => {} },
    argTypes: {
      kind: { control: "select", options: PRIMER_KINDS },
      platform: { control: "radio", options: ["ios", "android", "web"] },
      state: { control: "radio", options: ["notAsked", "denied", "limited", "granted"] },
    },
  });

  const none = () => {};
</script>

<Story name="Default" />

<!-- The location primer says what the plan requires, per platform. -->
<Story name="Location">
  {#snippet template()}
    <Stack gap="800">
      <PermissionPrimer kind="locationWhileUsing" platform="ios" onContinue={none} onSkip={none} />
      <PermissionPrimer kind="locationWhileUsing" platform="android" onContinue={none} onSkip={none} />
      <PermissionPrimer kind="locationWhileUsing" platform="web" onContinue={none} onSkip={none} />
    </Stack>
  {/snippet}
</Story>

<!-- The explainer that has no system prompt: sharing during your run. -->
<Story name="SharingDuringRun">
  {#snippet template()}
    <Stack gap="800">
      <PermissionPrimer kind="locationRun" platform="ios" onContinue={none} />
      <PermissionPrimer kind="locationRun" platform="android" onContinue={none} />
    </Stack>
  {/snippet}
</Story>

<!-- Blocked, limited and allowed: asking again cannot help, so it opens the settings. -->
<Story name="States">
  {#snippet template()}
    <Stack gap="800">
      <PermissionPrimer kind="locationWhileUsing" platform="ios" state="denied" onContinue={none} onOpenSettings={none} onSkip={none} />
      <PermissionPrimer kind="locationWhileUsing" platform="android" state="limited" onContinue={none} onOpenSettings={none} onSkip={none} />
      <PermissionPrimer kind="notifications" platform="web" state="denied" onContinue={none} onSkip={none} />
      <PermissionPrimer kind="notifications" platform="ios" state="granted" onContinue={none} />
    </Stack>
  {/snippet}
</Story>

<!-- The other kinds. -->
<Story name="Kinds">
  {#snippet template()}
    <Stack gap="800">
      {#each PRIMER_KINDS.filter((k) => k !== "locationWhileUsing" && k !== "locationRun") as kind (kind)}
        <PermissionPrimer {kind} platform="web" onContinue={none} onSkip={none} />
      {/each}
      <PermissionPrimer kind="pwaInstall" platform="ios" onContinue={none} />
    </Stack>
  {/snippet}
</Story>

<!-- The screen has its own title: the heading stays for screen readers only. -->
<Story name="HiddenTitle">
  {#snippet template()}
    <PermissionPrimer kind="locationWhileUsing" platform="ios" hideTitle onContinue={none} onSkip={none} />
  {/snippet}
</Story>
