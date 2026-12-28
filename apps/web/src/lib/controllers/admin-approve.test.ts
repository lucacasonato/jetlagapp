import { ApiProblemError, NetworkError } from "@jetlag/client";
import type { Api } from "@jetlag/client";
import { expect, test, vi } from "vitest";
import {
  type ApprovalDeps,
  type ApprovalState,
  DeviceApproval,
  userCodeOf,
} from "./admin-approve.ts";
import { PasskeyFailure, type Passkeys } from "./passkeys.ts";
import { StepUp } from "./step-up.ts";

function problem(code: string, params: Record<string, unknown> = {}) {
  return new ApiProblemError({
    type: "about:blank",
    status: 400,
    code,
    params,
    requestId: "r",
  } as never);
}

const passkeys = (over: Partial<Passkeys> = {}): Passkeys => ({
  supported: () => true,
  autofillSupported: () => Promise.resolve(false),
  create: () => Promise.resolve({}),
  get: () => Promise.resolve({ id: "asserted" }),
  cancel: () => {},
  ...over,
});

interface Fakes {
  admin?: () => Promise<{ admin: boolean }>;
  approve?: (input: { userCode: string }) => Promise<{ approved: true }>;
  start?: () => Promise<{ challengeId: string; expiresAt: string }>;
  stepUpEmail?: (
    input: { challengeId: string; code: string },
  ) => Promise<unknown>;
  stepUpPasskey?: (input: unknown) => Promise<unknown>;
  passkeys?: Passkeys;
  email?: () => Promise<string | null>;
}

function setup(f: Fakes = {}) {
  const approve = vi.fn(
    f.approve ?? (() => Promise.resolve({ approved: true as const })),
  );
  const start = vi.fn(
    f.start ??
      (() =>
        Promise.resolve({
          challengeId: "vch_1",
          expiresAt: "2026-12-25T10:10:00Z",
        })),
  );
  const stepUpEmail = vi.fn(
    f.stepUpEmail ?? (() => Promise.resolve({ validUntil: "x" })),
  );
  const stepUpPasskey = vi.fn(
    f.stepUpPasskey ?? (() => Promise.resolve({ validUntil: "x" })),
  );
  const auth = {
    email: {
      challenge: () =>
        Promise.resolve({
          challenge: "c",
          difficulty: 0,
          expiresAt: "2026-12-25T10:02:00Z",
        }),
      start,
    },
    passkey: {
      authenticateOptions: () =>
        Promise.resolve({ challengeId: "pk_1", options: {} }),
    },
    stepUp: { email: stepUpEmail, passkey: stepUpPasskey },
  };
  const stepUp = new StepUp({
    api: { auth } as unknown as Pick<Api, "auth">,
    prove: () => Promise.resolve({ kind: "pow", challenge: "c", answer: "0" }),
    passkeys: f.passkeys ?? passkeys(),
    locale: "en",
  });
  const deps: ApprovalDeps = {
    api: {
      me: { admin: f.admin ?? (() => Promise.resolve({ admin: true })) },
      admin: { auth: { deviceApprove: approve } },
    } as unknown as ApprovalDeps["api"],
    stepUp,
    email: f.email ?? (() => Promise.resolve("ada@example.test")),
    has: (key) => key.startsWith("error.auth."),
  };
  const flow = new DeviceApproval(deps);
  const seen: ApprovalState[] = [];
  flow.onChange((state) => seen.push(state));
  return { flow, approve, start, stepUpEmail, stepUpPasskey, seen };
}

test("a code is read with or without the dash, in any case", () => {
  expect(userCodeOf("GLWN-JSVR")).toBe("GLWN-JSVR");
  expect(userCodeOf("glwnjsvr")).toBe("GLWN-JSVR");
  expect(userCodeOf(" glwn - jsvr ")).toBe("GLWN-JSVR");
  // Too short, too long, or letters the server never uses.
  expect(userCodeOf("GLWN-JSV")).toBeUndefined();
  expect(userCodeOf("GLWN-JSVRB")).toBeUndefined();
  expect(userCodeOf("GLWA-JSVR")).toBeUndefined();
  expect(userCodeOf("GLW1-JSVR")).toBeUndefined();
});

test("only an admin gets the code field", async () => {
  const admin = setup();
  await admin.flow.load();
  expect(admin.flow.state).toEqual({ step: "enter", status: "idle" });

  const other = setup({ admin: () => Promise.resolve({ admin: false }) });
  await other.flow.load();
  expect(other.flow.state).toEqual({ step: "notAdmin" });

  const offline = setup({
    admin: () => Promise.reject(new NetworkError("down")),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  await offline.flow.load();
  expect(offline.flow.state).toEqual({ step: "checkFailed" });
});

test("a fresh session approves the code at once, in the api's format", async () => {
  const { flow, approve, seen } = setup();
  await flow.load();
  await flow.approve("glwnjsvr");
  expect(approve).toHaveBeenCalledWith({ userCode: "GLWN-JSVR" });
  expect(seen.map((s) => s.step)).toEqual([
    "checking",
    "enter",
    "enter",
    "approved",
  ]);
  expect(flow.state).toEqual({ step: "approved", code: "GLWN-JSVR" });

  flow.restart();
  expect(flow.state).toEqual({ step: "enter", status: "idle" });
});

test("a code that cannot be one is refused without a call", async () => {
  const { flow, approve } = setup();
  await flow.load();
  await flow.approve("GLWA-JSVR");
  expect(approve).not.toHaveBeenCalled();
  expect(flow.state).toEqual({
    step: "enter",
    status: "error",
    error: { key: "profile.admin.codeInvalid" },
  });
  flow.edited();
  expect(flow.state).toEqual({ step: "enter", status: "idle" });
});

test("unknown and expired codes, and other failures, say so at the field", async () => {
  for (
    const [error, key] of [
      [problem("auth.device_code_invalid"), "error.auth.device_code_invalid"],
      [problem("auth.device_expired"), "error.auth.device_expired"],
      [new NetworkError("down"), "error.offline.needs_connection"],
    ] as const
  ) {
    const { flow } = setup({ approve: () => Promise.reject(error) });
    await flow.load();
    await flow.approve("GLWN-JSVR");
    expect(flow.state).toEqual({
      step: "enter",
      status: "error",
      error: { key },
    });
  }
});

test("an account that lost its admin role sees that it is none", async () => {
  const { flow } = setup({
    approve: () => Promise.reject(problem("auth.forbidden")),
  });
  await flow.load();
  await flow.approve("GLWN-JSVR");
  expect(flow.state).toEqual({ step: "notAdmin" });
});

test("step-up by passkey, then the same code is approved", async () => {
  const approve = vi.fn()
    .mockRejectedValueOnce(problem("auth.step_up_required"))
    .mockResolvedValueOnce({ approved: true });
  const { flow, stepUpPasskey } = setup({ approve });
  await flow.load();
  await flow.approve("GLWN-JSVR");
  expect(flow.state).toEqual({ step: "stepUp", passkeys: true });

  await flow.withPasskey();
  expect(stepUpPasskey).toHaveBeenCalledWith({
    challengeId: "pk_1",
    response: { id: "asserted" },
  });
  expect(approve).toHaveBeenNthCalledWith(2, { userCode: "GLWN-JSVR" });
  expect(flow.state).toEqual({ step: "approved", code: "GLWN-JSVR" });
});

test("a closed passkey sheet is a note, a device without passkeys offers email", async () => {
  const cancelled = setup({
    approve: () => Promise.reject(problem("auth.step_up_required")),
    passkeys: passkeys({
      get: () => Promise.reject(new PasskeyFailure("cancelled")),
    }),
  });
  await cancelled.flow.load();
  await cancelled.flow.approve("GLWN-JSVR");
  await cancelled.flow.withPasskey();
  expect(cancelled.flow.state).toEqual({
    step: "stepUp",
    passkeys: true,
    busy: undefined,
    notice: { key: "profile.admin.passkeyCancelled" },
    error: undefined,
  });

  const none = setup({
    approve: () => Promise.reject(problem("auth.step_up_required")),
    passkeys: passkeys({ supported: () => false }),
  });
  await none.flow.load();
  await none.flow.approve("GLWN-JSVR");
  expect(none.flow.state).toEqual({ step: "stepUp", passkeys: false });
});

test("step-up by email code: send, a wrong code, the right one, then approved", async () => {
  const approve = vi.fn()
    .mockRejectedValueOnce(problem("auth.step_up_required"))
    .mockResolvedValueOnce({ approved: true });
  const stepUpEmail = vi.fn()
    .mockRejectedValueOnce(problem("auth.code_invalid", { attemptsLeft: 4 }))
    .mockResolvedValueOnce({ validUntil: "x" });
  const { flow, start } = setup({ approve, stepUpEmail });
  await flow.load();
  await flow.approve("GLWN-JSVR");
  await flow.withEmail();
  expect(start).toHaveBeenCalledWith(
    expect.objectContaining({ email: "ada@example.test", purpose: "signin" }),
    { context: { retryRateLimit: false } },
  );
  expect(flow.state).toEqual({
    step: "code",
    email: "ada@example.test",
    phase: "awaiting",
  });

  await flow.verifyCode("000000");
  expect(flow.state).toMatchObject({
    step: "code",
    phase: "wrong",
    attemptsLeft: 4,
  });

  await flow.verifyCode("123456");
  expect(stepUpEmail).toHaveBeenLastCalledWith(
    { challengeId: "vch_1", code: "123456" },
    { context: { retryRateLimit: false } },
  );
  expect(approve).toHaveBeenCalledTimes(2);
  expect(flow.state).toEqual({ step: "approved", code: "GLWN-JSVR" });
});

test("a step-up that is still not enough says so instead of asking silently", async () => {
  const { flow } = setup({
    approve: () => Promise.reject(problem("auth.step_up_required")),
  });
  await flow.load();
  await flow.approve("GLWN-JSVR");
  await flow.withPasskey();
  expect(flow.state).toEqual({
    step: "stepUp",
    passkeys: true,
    error: { key: "error.auth.step_up_required" },
  });
});

test("too many codes, a resend, and going back to the choice", async () => {
  const limited = setup({
    approve: () => Promise.reject(problem("auth.step_up_required")),
    start: () => Promise.reject(problem("rate_limit.exceeded")),
  });
  await limited.flow.load();
  await limited.flow.approve("GLWN-JSVR");
  await limited.flow.withEmail();
  expect(limited.flow.state).toMatchObject({
    step: "stepUp",
    error: { key: "onboarding.otp.resendLimitedPlain" },
  });

  const { flow, start } = setup({
    approve: () => Promise.reject(problem("auth.step_up_required")),
  });
  await flow.load();
  await flow.approve("GLWN-JSVR");
  await flow.withEmail();
  await flow.resend();
  expect(start).toHaveBeenCalledTimes(2);
  expect(flow.state).toMatchObject({
    step: "code",
    phase: "awaiting",
    resendNotice: { key: "profile.admin.codeResent" },
  });
  flow.chooseAnother();
  expect(flow.state).toEqual({ step: "stepUp", passkeys: true });
});

test("an account without an address is told to use its passkey", async () => {
  const { flow, start } = setup({
    approve: () => Promise.reject(problem("auth.step_up_required")),
    email: () => Promise.resolve(null),
  });
  await flow.load();
  await flow.approve("GLWN-JSVR");
  await flow.withEmail();
  expect(start).not.toHaveBeenCalled();
  expect(flow.state).toMatchObject({ error: { key: "profile.admin.noEmail" } });
});
