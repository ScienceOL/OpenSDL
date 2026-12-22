import type { ClientModuleConfirmationCancelled } from "@liyanlabs/plugin-sdk";
/** Match the declared SDK code across separately bundled module/host realms. */
export function isConfirmationCancelled(error: unknown): boolean {
  const code: ClientModuleConfirmationCancelled["code"] =
    "client_module_confirmation_cancelled";
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}
export function isOperationCancelled(error: unknown): boolean {
  return (
    isConfirmationCancelled(error) ||
    (error instanceof Error && error.name === "AbortError")
  );
}
