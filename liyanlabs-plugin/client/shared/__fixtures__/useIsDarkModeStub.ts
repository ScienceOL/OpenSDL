import { useEffect, useState } from "react";

function readDocumentDark(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
  );
}

export function useIsDarkMode(): boolean {
  const [isDark, setIsDark] = useState<boolean>(readDocumentDark);

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    setIsDark(readDocumentDark());
    const observer = new MutationObserver(() => {
      setIsDark(readDocumentDark());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => {
      observer.disconnect();
    };
  }, []);

  return isDark;
}
