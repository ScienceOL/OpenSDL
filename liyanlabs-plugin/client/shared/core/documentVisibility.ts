import { useSyncExternalStore } from "react";

export function isDocumentVisible(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState !== "hidden"
  );
}

export function subscribeDocumentVisibility(listener: () => void): () => void {
  if (
    typeof document === "undefined" ||
    typeof document.addEventListener !== "function"
  ) {
    return () => {};
  }
  document.addEventListener("visibilitychange", listener);
  return () => {
    document.removeEventListener("visibilitychange", listener);
  };
}

function getServerDocumentVisibleSnapshot(): boolean {
  return true;
}

export function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    subscribeDocumentVisibility,
    isDocumentVisible,
    getServerDocumentVisibleSnapshot,
  );
}
