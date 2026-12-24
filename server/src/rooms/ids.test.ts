import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { newSeed } from "@jetlag/rules";
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  formatJoinCode,
  newInviteToken,
  newJoinCode,
  newRoomId,
  normalizeJoinCode,
} from "./ids.ts";
import { openSeed, sealSeed } from "./seedbox.ts";

Deno.test("join codes have no ambiguous characters and survive being typed", () => {
  for (const bad of "0O1IL") assert(!CODE_ALPHABET.includes(bad), bad);
  const seen = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const code = newJoinCode();
    assertEquals(code.length, CODE_LENGTH);
    assert([...code].every((c) => CODE_ALPHABET.includes(c)), code);
    seen.add(code);
    assertEquals(normalizeJoinCode(formatJoinCode(code).toLowerCase()), code);
    assertEquals(
      normalizeJoinCode(` ${code.slice(0, 3)} ${code.slice(3)} `),
      code,
    );
  }
  assert(seen.size > 490, "codes are random");
  assertEquals(formatJoinCode("K7P2QM"), "K7P-2QM");
});

Deno.test("only text shaped like a code is a code", () => {
  for (
    const text of ["", "K7P-2Q", "K7P-2QMM", "K7P-2Q0", "k7p-2ql", "tok_en"]
  ) {
    assertEquals(normalizeJoinCode(text), null, text);
  }
  // A link token never looks like a code.
  for (let i = 0; i < 50; i++) {
    assertEquals(normalizeJoinCode(newInviteToken()), null);
  }
});

Deno.test("tokens and ids carry the random bits they promise", () => {
  const token = newInviteToken();
  assertEquals(token.length, 32);
  assert(/^[A-Za-z0-9_-]+$/.test(token));
  assertNotEquals(token, newInviteToken());
  assert(/^rom_[A-Za-z0-9_-]{22}$/.test(newRoomId("rom")));
  assert(/^mbr_[A-Za-z0-9_-]{22}$/.test(newRoomId("mbr")));
});

Deno.test("a sealed seed opens only with its key and its game", async () => {
  const seed = newSeed((n) => crypto.getRandomValues(new Uint8Array(n)));
  const secret = "s".repeat(40);
  const sealed = await sealSeed(secret, "rom_a", seed);
  assertEquals(await openSeed(secret, "rom_a", sealed), seed);
  assertEquals(await openSeed(secret, "rom_b", sealed), null);
  assertEquals(await openSeed("t".repeat(40), "rom_a", sealed), null);
  // The same seed seals to different bytes each time, and holds no plaintext.
  const again = await sealSeed(secret, "rom_a", seed);
  assertNotEquals(sealed, again);
  const hex = [...seed].map((b) => b.toString(16).padStart(2, "0")).join("");
  assert(!new TextDecoder().decode(sealed).includes(hex));
});
