import type { OsdlSendCommandResult } from "./contract";

export function requireCommandAcknowledgement(
  result: OsdlSendCommandResult,
): "accepted" | "succeeded" {
  if (
    (result.status !== "accepted" && result.status !== "succeeded") ||
    result.error
  ) {
    throw new Error(result.error?.message || "Device command failed");
  }
  return result.status;
}
