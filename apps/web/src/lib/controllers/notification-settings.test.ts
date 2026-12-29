import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
} from "@jetlag/api";
import { describe, expect, test, vi } from "vitest";
import { NotificationSettingsModel } from "./notification-settings.ts";

/** An api whose `update` answers when the test says so. */
function fake(initial: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS) {
  const saved: NotificationSettings[] = [];
  const waiting: {
    settings: NotificationSettings;
    done: (outcome: "ok" | Error) => void;
  }[] = [];
  const api = {
    get: vi.fn(() => Promise.resolve(initial)),
    update: vi.fn((settings: NotificationSettings) =>
      new Promise<NotificationSettings>((resolve, reject) => {
        waiting.push({
          settings,
          done: (outcome) => {
            if (outcome === "ok") {
              saved.push(settings);
              resolve(settings);
            } else reject(outcome);
          },
        });
      })
    ),
    test: vi.fn(() => Promise.resolve({ devices: 2 })),
  };
  const model = new NotificationSettingsModel(api, () => "Europe/Zurich");
  return { api, model, saved, waiting };
}

const settingsOf = (model: NotificationSettingsModel) => {
  const state = model.state;
  if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
  return state;
};

describe("NotificationSettingsModel", () => {
  test("loads the settings, and says when it can't", async () => {
    const ok = fake();
    expect(ok.model.state.kind).toBe("loading");
    await ok.model.load();
    expect(settingsOf(ok.model).settings).toEqual(
      DEFAULT_NOTIFICATION_SETTINGS,
    );

    const failing = fake();
    failing.api.get.mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await failing.model.load();
    expect(failing.model.state.kind).toBe("failed");
  });

  test("a switch moves at once and saves the whole settings", async () => {
    const { model, waiting, api } = fake();
    await model.load();
    const change = model.setCategory("chat", false);
    // Before the answer: shown as off, and saving.
    const during = settingsOf(model);
    expect(during.settings.categories.chat).toBe(false);
    expect(during.saving).toBe(true);
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(waiting[0]!.settings.categories.chat).toBe(false);
    expect(waiting[0]!.settings.categories.lobby).toBe(true);
    waiting[0]!.done("ok");
    await change;
    expect(settingsOf(model).saving).toBe(false);
    expect(settingsOf(model).saveFailed).toBe(false);
  });

  test("the master switch, hiding details and quiet hours", async () => {
    const { model, waiting } = fake();
    await model.load();
    const first = model.setMaster(false);
    waiting[0]!.done("ok");
    await first;
    expect(settingsOf(model).settings.master).toBe(false);

    const second = model.setHideDetails(true);
    waiting[1]!.done("ok");
    await second;
    expect(settingsOf(model).settings.hideDetails).toBe(true);

    const third = model.setQuietHours({ enabled: true, from: "23:00" });
    waiting[2]!.done("ok");
    await third;
    // The zone is the device's, whatever it was.
    expect(settingsOf(model).settings.quietHours).toEqual({
      enabled: true,
      from: "23:00",
      to: "08:00",
      timeZone: "Europe/Zurich",
    });
  });

  test("a failed save puts the switch back and says so", async () => {
    const { model, waiting } = fake();
    await model.load();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const change = model.setCategory("lobby", false);
    expect(settingsOf(model).settings.categories.lobby).toBe(false);
    waiting[0]!.done(new Error("offline"));
    await change;
    const after = settingsOf(model);
    expect(after.settings.categories.lobby).toBe(true);
    expect(after.saveFailed).toBe(true);
    expect(after.saving).toBe(false);
  });

  test("two quick changes are saved one after the other, the last one wins", async () => {
    const { model, waiting, api, saved } = fake();
    await model.load();
    const a = model.setCategory("chat", false);
    const b = model.setCategory("lobby", false);
    // Only one save at a time.
    expect(api.update).toHaveBeenCalledTimes(1);
    waiting[0]!.done("ok");
    await vi.waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(waiting[1]!.settings.categories).toMatchObject({
      chat: false,
      lobby: false,
    });
    waiting[1]!.done("ok");
    await Promise.all([a, b]);
    const state = settingsOf(model);
    expect(state.saving).toBe(false);
    expect(state.settings.categories).toMatchObject({
      chat: false,
      lobby: false,
    });
    expect(saved).toHaveLength(2);
  });

  test("the test notification reports the devices it went to", async () => {
    const { model, api } = fake();
    await model.load();
    await model.sendTest();
    expect(api.test).toHaveBeenCalledTimes(1);
    const state = settingsOf(model);
    expect(state.test).toEqual({ kind: "sent", devices: 2 });
    expect(state.testing).toBe(false);

    api.test.mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await model.sendTest();
    expect(settingsOf(model).test).toEqual({ kind: "failed" });
  });
});
