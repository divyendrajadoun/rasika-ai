import { describe, expect, it } from "vitest";
import { canRetry, RETRY_AFTER_SEC } from "./recovery";

describe("attempt recovery", () => {
  const stale = RETRY_AFTER_SEC * 1000;
  const job = { id: "current", status: "planning", updatedAt: new Date(0) };
  it("accepts an interrupted job only after the heartbeat grace period", () => {
    expect(canRetry(job, "current", stale - 1)).toBe(false);
    expect(canRetry(job, "current", stale)).toBe(true);
  });
  it("rejects old forms even when a later attempt failed", () => {
    const failed = { ...job, status: "failed" };
    expect(canRetry(failed, "old", stale)).toBe(false);
    expect(canRetry(failed, "current", 1)).toBe(true);
  });
  it.each(["done", "canceled", "draft", "ready_preview", "awaiting_shot_review"])(
    "does not retry %s", (status) => {
      expect(canRetry({ ...job, status }, "current", stale)).toBe(false);
    },
  );
});
