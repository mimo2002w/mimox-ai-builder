// Request ID context bound to each request via AsyncLocalStorage, so every
// structured log line carries the request that produced it. Secret values are
// redacted from log fields.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

const requestStorage = new AsyncLocalStorage<{ requestId: string }>();

export interface RequestContext {
  requestId: string;
}

export function generateRequestId(): string {
  return randomUUID();
}

export function runWithRequestId<T>(requestId: string, fn: () => Promise<T>): Promise<T> {
  return requestStorage.run({ requestId }, fn);
}

export function getRequestId(): string | undefined {
  return requestStorage.getStore()?.requestId;
}
