// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearLaboratoryViewMemory,
  readLaboratoryViewMemory,
  writeLaboratoryViewMemory,
} from "./laboratoryViewMemory";

describe("laboratoryViewMemory", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearLaboratoryViewMemory();
    localStorage.clear();
  });

  it("persists gallery and detail memory per OpenSDL identity", () => {
    expect(readLaboratoryViewMemory("runner-a")).toBeNull();

    writeLaboratoryViewMemory("runner-a", { mode: "detail", labId: "lab-42" });
    writeLaboratoryViewMemory("runner-b", { mode: "gallery" });

    expect(readLaboratoryViewMemory("runner-a")).toEqual({
      mode: "detail",
      labId: "lab-42",
    });
    expect(readLaboratoryViewMemory("runner-b")).toEqual({ mode: "gallery" });
  });

  it("ignores malformed localStorage payloads and empty identities", () => {
    localStorage.setItem(
      "opensdl:laboratory:view-memory:v1:broken-json",
      "{invalid",
    );
    localStorage.setItem(
      "opensdl:laboratory:view-memory:v1:empty-lab",
      JSON.stringify({ mode: "detail", labId: "   " }),
    );
    localStorage.setItem(
      "opensdl:laboratory:view-memory:v1:bad-mode",
      JSON.stringify({ mode: "unknown" }),
    );

    expect(readLaboratoryViewMemory("")).toBeNull();
    expect(readLaboratoryViewMemory("broken-json")).toBeNull();
    expect(readLaboratoryViewMemory("empty-lab")).toBeNull();
    expect(readLaboratoryViewMemory("bad-mode")).toBeNull();
  });

  it("falls back to in-memory storage when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("SecurityError");
    });

    writeLaboratoryViewMemory("restricted", {
      mode: "detail",
      labId: "lab-99",
    });
    expect(readLaboratoryViewMemory("restricted")).toEqual({
      mode: "detail",
      labId: "lab-99",
    });
  });

  it("clears one identity or all laboratory view keys without touching unrelated storage", () => {
    localStorage.setItem("unrelated:key", "keep");
    writeLaboratoryViewMemory("runner-a", { mode: "detail", labId: "lab-1" });
    writeLaboratoryViewMemory("runner-b", { mode: "detail", labId: "lab-2" });

    clearLaboratoryViewMemory("runner-a");
    expect(readLaboratoryViewMemory("runner-a")).toBeNull();
    expect(readLaboratoryViewMemory("runner-b")).toEqual({
      mode: "detail",
      labId: "lab-2",
    });

    clearLaboratoryViewMemory();
    expect(readLaboratoryViewMemory("runner-b")).toBeNull();
    expect(localStorage.getItem("unrelated:key")).toBe("keep");
  });
});
