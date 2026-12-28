import { expect, test } from "vitest";
import { decideSoftware } from "./surface.ts";

const slow = () => true;
const fast = () => false;
const never = () => {
  throw new Error("a named renderer is not timed");
};

test("a named GPU is believed, even when its first draw is slow", () => {
  const metal =
    "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)";
  expect(decideSoftware(metal, "MacIntel", slow)).toBe(false);
  expect(decideSoftware(metal, "MacIntel", never)).toBe(false);
});

test("software names are the CPU without timing", () => {
  const swiftshader =
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)";
  expect(decideSoftware(swiftshader, "Linux x86_64", never)).toBe(true);
  expect(decideSoftware("llvmpipe (LLVM 15.0.7, 256 bits)", "Linux", never))
    .toBe(true);
});

test("Apple GPU on Linux is the CPU", () => {
  expect(decideSoftware("Apple GPU", "Linux x86_64", fast)).toBe(true);
});

test("a hidden name is judged by the first draw", () => {
  expect(decideSoftware("Apple GPU", "MacIntel", slow)).toBe(true);
  expect(decideSoftware("Apple GPU", "MacIntel", fast)).toBe(false);
  expect(decideSoftware("WebKit WebGL", "iPhone", slow)).toBe(true);
  expect(decideSoftware("", "Win32", slow)).toBe(true);
  expect(decideSoftware("", "Win32", fast)).toBe(false);
});
