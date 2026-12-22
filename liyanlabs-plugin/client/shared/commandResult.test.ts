import { describe, expect, it } from "vitest";
import { requireCommandAcknowledgement } from "./commandResult";
describe("command acknowledgements", () => {
  for (const status of ["accepted", "succeeded"] as const) {
    it(`allows ${status} without inventing a physical outcome`, () => {
      expect(() =>
        requireCommandAcknowledgement({
          command_id: "chosen",
          device_id: "pump",
          status,
        }),
      ).not.toThrow();
    });
  }
  for (const status of ["failed", "cancelled", "unknown"] as const) {
    it(`rejects ${status}`, () => {
      expect(() =>
        requireCommandAcknowledgement({
          command_id: "chosen",
          device_id: "pump",
          status,
        }),
      ).toThrow();
    });
  }
});
