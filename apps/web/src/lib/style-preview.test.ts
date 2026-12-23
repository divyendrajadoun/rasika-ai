import { describe, expect, it } from "vitest";
import {
  isProjectKey,
  parsePreviewStatus,
  previewCountKey,
  previewStatusKey,
  previewsLeft,
} from "./style-preview";

describe("style preview contract", () => {
  it("names the Redis keys the worker reads and writes", () => {
    expect(previewCountKey("p1")).toBe("rasika:stylepreview:count:p1");
    expect(previewStatusKey("x9")).toBe("rasika:stylepreview:x9");
  });

  it("parses the worker's status JSON defensively", () => {
    expect(parsePreviewStatus(null)).toBeNull();
    expect(parsePreviewStatus("not json")).toBeNull();
    expect(parsePreviewStatus('{"status":"odd"}')).toBeNull();
    expect(parsePreviewStatus('{"status":"working","progress":140,"message":"Cutting"}')).toEqual({
      status: "working",
      progress: 100,
      message: "Cutting",
    });
    expect(
      parsePreviewStatus('{"status":"done","progress":100,"message":"","key":"u/a/p/b/x.mp4"}'),
    ).toEqual({ status: "done", progress: 100, message: "", key: "u/a/p/b/x.mp4" });
    expect(parsePreviewStatus('{"status":"failed","error":"boom"}')).toMatchObject({
      status: "failed",
      progress: 0,
      error: "boom",
    });
  });

  it("only signs keys inside the project's own prefix", () => {
    expect(isProjectKey("u/a/p/b/previews/1.mp4", "a", "b")).toBe(true);
    expect(isProjectKey("u/a/p/c/previews/1.mp4", "a", "b")).toBe(false);
    expect(isProjectKey("u/a/p/b/../c/x.mp4", "a", "b")).toBe(false);
    expect(isProjectKey("u/a/p/b/", "a", "b")).toBe(false);
  });

  it("counts the free previews left", () => {
    expect(previewsLeft(0)).toBe(3);
    expect(previewsLeft(3)).toBe(0);
    expect(previewsLeft(5)).toBe(0);
  });
});
