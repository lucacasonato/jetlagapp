// Presence decides push against in-app (05 §7.2): a device whose foreground
// socket answers within 2 s gets no push. Wired through the real gateway and
// the real push service.
import { assertEquals } from "@std/assert";
import { gameVisibility } from "@jetlag/rules";
import { milliseconds, seconds } from "@jetlag/time";
import type {
  PushMessage,
  PushProvider,
  PushResult,
  PushTarget,
} from "../drivers/push.ts";
import { decide, PushService } from "../push/service.ts";
import { domainEvent, seedDevice, seedUser, userOf } from "../push/testing.ts";
import { RUN, SAMPLES } from "./sentinels.ts";
import { GAME, harness, settle } from "./testing.ts";

class Recorder implements PushProvider {
  readonly sent: { target: PushTarget; message: PushMessage }[] = [];
  send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    this.sent.push({ target, message });
    return Promise.resolve({ status: "delivered" });
  }
  to(device: string): number {
    return this.sent.filter((s) => s.target.token === `apns-token-${device}`)
      .length;
  }
}

async function setup() {
  const h = await harness();
  for (const name of ["cy", "di"]) {
    seedUser(h.storage.main, `usr_${name}`);
    seedDevice(h.storage.main, {
      id: `${name}-dev`,
      userId: `usr_${name}`,
      platform: "ios",
    });
  }
  const provider = new Recorder();
  const service = new PushService({
    main: h.storage.main,
    ephemeral: h.storage.ephemeral,
    provider,
    clock: h.sim.clock,
    scheduler: h.sim.scheduler,
    userOf,
    foreground: (deviceId) => h.gateway.foreground(deviceId),
  });
  const actor = (await h.runtime.actor(GAME))!;
  service.attach(actor, (state) => state);
  const hidingStarted = () =>
    h.emit("HidingPeriodStarted", SAMPLES.HidingPeriodStarted, RUN);
  return { h, provider, service, hidingStarted };
}

const connectFg = async (
  h: Awaited<ReturnType<typeof setup>>["h"],
  name: string,
) => {
  const socket = await h.connect(name);
  await socket.say({ t: "state", fg: true });
  return socket;
};

Deno.test("a foreground socket that answers within 2 s suppresses the push", async () => {
  const { h, provider, service, hidingStarted } = await setup();
  const cy = await connectFg(h, "cy");
  await hidingStarted();
  // The gateway asked: ping, and the app answers.
  assertEquals(cy.take().map((f) => f.t), ["ping"]);
  await h.sim.advance(milliseconds(500));
  await cy.say({ t: "pong" });
  await service.idle();
  assertEquals(provider.to("cy-dev"), 0);
  // A device with no socket is pushed as before.
  assertEquals(provider.to("di-dev"), 1);
  await h.sim.advance(seconds(10));
  assertEquals(provider.to("cy-dev"), 0);
  await h.stop();
});

Deno.test("a foreground socket that does not answer within 2 s gets the push", async () => {
  const { h, provider, service, hidingStarted } = await setup();
  const cy = await connectFg(h, "cy");
  await hidingStarted();
  cy.take();
  await h.sim.advance(milliseconds(1900));
  await settle();
  await service.idle();
  assertEquals(provider.to("cy-dev"), 0);
  await h.sim.advance(milliseconds(100));
  await settle();
  await service.idle();
  assertEquals(provider.to("cy-dev"), 1);
  await h.stop();
});

Deno.test("a socket in the background does not hold the push back", async () => {
  const { h, provider, service, hidingStarted } = await setup();
  const cy = await h.connect("cy");
  await cy.say({ t: "state", fg: false });
  cy.take();
  await hidingStarted();
  await service.idle();
  assertEquals(provider.to("cy-dev"), 1);
  assertEquals(cy.take(), []);
  await h.stop();
});

Deno.test("a socket that closes during the wait counts as not foreground", async () => {
  const { h, provider, service, hidingStarted } = await setup();
  const cy = await connectFg(h, "cy");
  await hidingStarted();
  cy.handle!.closed();
  await settle();
  await service.idle();
  assertEquals(provider.to("cy-dev"), 1);
  await h.stop();
});

Deno.test("a subject resolved while the push waits is dropped", async () => {
  const { h, provider, service, hidingStarted } = await setup();
  const cy = await connectFg(h, "cy");
  await hidingStarted();
  cy.take();
  const projected = gameVisibility.project(
    domainEvent("HidingPeriodStarted", SAMPLES.HidingPeriodStarted, {
      runId: RUN,
    }),
    { class: "seeker_side" },
  )!;
  const notification = decide(projected, "seeker_side")!;
  service.resolveSubject(GAME, notification.subject);
  await h.sim.advance(seconds(3));
  await settle();
  await service.idle();
  assertEquals(provider.to("cy-dev"), 0);
  await h.stop();
});

Deno.test("presence is never sent to other sockets", async () => {
  const { h } = await setup();
  const cy = await connectFg(h, "cy");
  const ada = await h.connect("ada");
  await ada.say({ t: "sub", id: 2, game: GAME });
  ada.take();
  await cy.say({ t: "state", fg: false });
  await cy.say({ t: "state", fg: true });
  assertEquals(ada.take(), []);
  await h.stop();
});
