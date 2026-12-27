// The proof-of-work search, in a module Web Worker (SEC-02). It gets
// `{ challenge, bits }` and answers `{ answer }`.
import { solvePow } from "@jetlag/api/pow";
import type { PowWorkerReply, PowWorkerRequest } from "./email-proof.ts";

const scope = self as unknown as {
  onmessage: ((event: { data: PowWorkerRequest }) => void) | null;
  postMessage(message: PowWorkerReply): void;
};

scope.onmessage = (event) => {
  const { challenge, bits } = event.data;
  scope.postMessage({ answer: solvePow(challenge, bits) });
};
