<!--
  Help and about (controller): the version and platform of this install.
-->
<script lang="ts">
  import { userText } from "@jetlag/ui";
  import AboutView from "../views/AboutView.svelte";
  import { getAppContext } from "./context.ts";
  import { getProfileLayout } from "./profile-layout.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  const { app } = getAppContext();
  const layout = getProfileLayout();
</script>

<Screen id="profileAbout" bar={!layout.wide}>
  <AboutView
    version={userText(app.config.bundleId)}
    platform={ref(`profile.platform.${app.platform}`)}
    locale={userText(app.locale)}
  />
</Screen>
