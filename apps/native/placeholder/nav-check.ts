// TODO(CLI-01): goes away with the placeholder. A check of the native
// navigation chrome (NAT-03) for the E2E flows: the iOS tab bar, Android back
// (plain and predictive), and the native alert, menu, sheet, picker and share
// sheet. Built in with `JETLAG_NAV_CHECK=1`. Every result is a line of text on
// the page that the flows read (`tools/e2e/maestro/nav-check/nav.yaml`, the iOS UI test).
import type { JetlagBridge, NativeTab } from "@jetlag/bridge";

const tabs: NativeTab[] = [
  {
    id: "map",
    messageKey: "native.tab.map",
    icon: "nav.map",
    badge: null,
    dot: false,
  },
  {
    id: "feed",
    messageKey: "native.tab.feed",
    icon: "nav.chat",
    badge: null,
    dot: true,
  },
  {
    id: "game",
    messageKey: "native.tab.game",
    icon: "nav.cards",
    badge: 3,
    dot: false,
  },
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    node.setAttribute(name, value);
  }
  node.textContent = text;
  return node;
}

export function runNavCheck(bridge: JetlagBridge, say: (line: string) => void) {
  const root = el("section", { id: "nav-check" });
  document.body.prepend(root);
  const style = el("style");
  style.textContent = `
    #nav-check { padding-bottom: var(--wp-inset-bottom, 0px); }
    #nav-check button { font: inherit; margin: 2px; padding: 6px 10px; }
    #pause-overlay { position: fixed; inset: 0; z-index: 10; background: #fff; color: #000;
      display: flex; flex-direction: column; align-items: center; justify-content: space-between;
      box-sizing: border-box; padding: 64px 16px calc(var(--wp-inset-bottom, 0px) + 16px); }
    #pause-overlay[hidden] { display: none; }
    #nav-check-marker { position: fixed; left: 0; right: 0; bottom: var(--wp-inset-bottom, 0px);
      background: #fc0; color: #000; padding: 2px 8px; transition: bottom var(--wp-inset-duration, 0s); }
  `;
  document.head.append(style);
  const lines = {
    tab: el("p", { id: "nav-tab" }, "tab: none"),
    depth: el("p", { id: "nav-depth" }, "depth: 0"),
    handled: el("p", { id: "nav-handled" }, "back handled: false"),
    last: el("p", { id: "nav-last" }, "last: none"),
    inset: el("p", { id: "nav-inset" }, "inset: ?"),
  };
  const marker = el("div", { id: "nav-check-marker" }, "above the bar");
  document.body.append(marker);
  root.append(
    lines.tab,
    lines.depth,
    lines.handled,
    lines.last,
    lines.inset,
  );

  const report = (text: string) => {
    lines.last.textContent = `last: ${text}`;
    say(`nav ${text}`);
  };
  const showInset = () => {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue("--wp-inset-bottom").trim() || "unset";
    lines.inset.textContent = `inset: ${value}`;
  };
  addEventListener("navinset", showInset);
  showInset();

  const caps = bridge.capabilities;
  root.append(
    el(
      "p",
      { id: "nav-caps" },
      `caps: ${
        [
          "nav.v1",
          "nav.back.v1",
          "ui.native.v1",
          "ui.dateTimePicker.v1",
          "share.v1",
        ]
          .filter((c) => caps.has(c)).join(" ") || "none"
      }`,
    ),
  );

  const button = (label: string, run: (self: HTMLButtonElement) => void) => {
    const b = el("button", {
      id: `btn-${label.toLowerCase().replace(/\W+/g, "-")}`,
    }, label);
    b.addEventListener("click", () => run(b));
    root.append(b);
  };

  if (caps.has("nav.v1")) {
    bridge.nav.setTabs(tabs);
    lines.tab.textContent = "tab: map";
    bridge.nav.addListener("tabSelect", ({ id }) => {
      lines.tab.textContent = `tab: ${id}`;
      report(`tabSelect ${id}`);
    });
    bridge.nav.addListener(
      "tabReselect",
      ({ id }) => report(`tabReselect ${id}`),
    );
    let hidden = false;
    button("Toggle tab bar", () => {
      hidden = !hidden;
      bridge.nav.setTabBarHidden(hidden);
      report(`tab bar ${hidden ? "hidden" : "shown"}`);
    });
    button("Select feed", () => bridge.nav.select("feed"));

    // A full-screen overlay as the app draws it (a pause, the end of a game):
    // it covers the page, and the app hides the native tab bar while it is
    // open. Its action sits above the home indicator by the inset the shell
    // reports with the bar gone.
    const overlay = el("div", {
      id: "pause-overlay",
      role: "dialog",
      "aria-label": "Game paused",
    });
    overlay.hidden = true;
    const heading = el("h1", {}, "Game paused");
    const resume = el("button", { id: "btn-request-resume" }, "Request resume");
    resume.addEventListener("click", () => {
      overlay.hidden = true;
      bridge.nav.setTabBarHidden(false);
      report("pause overlay closed");
    });
    overlay.append(heading, resume);
    document.body.append(overlay);
    button("Pause overlay", () => {
      overlay.hidden = false;
      bridge.nav.setTabBarHidden(true);
      report("pause overlay open");
    });
  }

  // A stack of one kind of screen, for the back chain.
  let depth = 0;
  const setDepth = (n: number) => {
    depth = n;
    lines.depth.textContent = `depth: ${n}`;
    // The page takes back only while a screen is pushed; at the root the
    // shell moves the app to the background itself.
    const handled = n > 0;
    lines.handled.textContent = `back handled: ${handled}`;
    if (caps.has("nav.back.v1")) bridge.nav.setBackHandled(handled);
  };
  button("Push screen", () => setDepth(depth + 1));
  if (caps.has("nav.back.v1")) {
    const leave = (via: string) => {
      report(`back ${via} default`);
      bridge.nav.exitApp();
    };
    bridge.nav.addListener("back", () => {
      if (depth > 0) {
        setDepth(depth - 1);
        report("back plain handled");
      } else leave("plain");
    });
    bridge.nav.addListener("backProgress", ({ progress, edge }) => {
      lines.last.textContent = `last: backProgress ${
        progress.toFixed(1)
      } ${edge}`;
    });
    bridge.nav.addListener("backCancel", () => report("backCancel"));
    bridge.nav.addListener("backCommit", () => {
      if (depth > 0) {
        setDepth(depth - 1);
        report("backCommit handled");
      } else leave("commit");
    });
  }

  if (caps.has("ui.native.v1")) {
    button("Alert", async () => {
      const id = await bridge.ui.alert({
        titleKey: "native.channel.game_events.name",
        messageKey: "native.permission.notifications",
        args: {},
        actions: [
          { id: "cancel", labelKey: "native.common.cancel", style: "cancel" },
          { id: "ok", labelKey: "native.common.ok", style: "default" },
        ],
      });
      report(`alert ${id}`);
    });
    button("Action sheet", async () => {
      const index = await bridge.ui.actionSheet({
        titleKey: "native.channel.game_events.name",
        args: {},
        actions: [
          {
            id: "review",
            labelKey: "native.notification.action.review",
            style: "default",
          },
          { id: "cancel", labelKey: "native.common.cancel", style: "cancel" },
        ],
      });
      report(`sheet ${index}`);
    });
    button("Menu", async (self) => {
      const r = self.getBoundingClientRect();
      const id = await bridge.ui.menu({
        args: {},
        items: [
          {
            id: "review",
            labelKey: "native.notification.action.review",
            style: "default",
          },
          { id: "ok", labelKey: "native.common.ok", style: "destructive" },
        ],
        anchor: { x: r.x, y: r.y, width: r.width, height: r.height },
      });
      report(`menu ${id}`);
    });
  }
  if (caps.has("ui.dateTimePicker.v1")) {
    button("Date picker", async () => {
      const value = await bridge.ui.pickDateTime({
        value: "2026-12-24T09:00:00+01:00[Europe/Paris]" as never,
        zone: "Europe/Paris" as never,
      });
      report(`date ${value}`);
    });
  }
  if (caps.has("share.v1")) {
    button("Share", async () => {
      const result = await bridge.share.share({
        url: "https://example.com/j/abc",
        textKey: "native.channel.game_events.name",
      });
      report(`share ${result.completed}`);
    });
  }
}
