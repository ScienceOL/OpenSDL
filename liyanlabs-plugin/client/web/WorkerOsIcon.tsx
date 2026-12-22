import { Cpu } from "lucide-react";
import type { OsdlWorkerOs } from "../shared/contract";

const WORKER_OS_GLYPHS: Record<
  OsdlWorkerOs,
  { readonly viewBox: string; readonly paths: readonly string[] }
> = {
  windows: {
    viewBox: "0 0 24 24",
    paths: [
      "M3 5.55 10.6 4.5v7.05H3V5.55Zm8.6-1.2L21 3v8.55h-9.4V4.35ZM3 12.55h7.6v7.05L3 18.55v-6Zm8.6 0H21V21l-9.4-1.35v-7.1Z",
    ],
  },
  ubuntu: {
    viewBox: "0 0 24 24",
    paths: [
      "M5.98 8.27A7.95 7.95 0 0 1 13.28 4.05L13.18 6.85A5.15 5.15 0 0 0 8.45 9.58Z",
      "M19.74 7.79A7.95 7.95 0 0 1 19.74 16.21L17.37 14.73A5.15 5.15 0 0 0 17.37 9.27Z",
      "M13.28 19.95A7.95 7.95 0 0 1 5.98 15.73L8.45 14.42A5.15 5.15 0 0 0 13.18 17.15Z",
      "M7.05 12.00A2.2 2.2 0 1 0 2.65 12.00A2.2 2.2 0 1 0 7.05 12.00Z",
      "M19.28 4.94A2.2 2.2 0 1 0 14.88 4.94A2.2 2.2 0 1 0 19.28 4.94Z",
      "M19.28 19.06A2.2 2.2 0 1 0 14.88 19.06A2.2 2.2 0 1 0 19.28 19.06Z",
    ],
  },
  linux: {
    viewBox: "0 0 24 24",
    paths: [
      "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 2v12h14V6H5Z",
      "M7.45 9.25 8.8 7.9 12.9 12l-4.1 4.1-1.35-1.35L10.2 12 7.45 9.25Z",
      "M12.5 14.3h4.5v1.9h-4.5v-1.9Z",
    ],
  },
  macos: {
    viewBox: "0 0 24 24",
    paths: [
      "M16.36 12.75c-.02-2.18 1.78-3.24 1.86-3.29-1.02-1.49-2.6-1.69-3.15-1.71-1.33-.14-2.62.79-3.3.79-.69 0-1.74-.77-2.86-.75-1.46.02-2.82.86-3.57 2.18-1.54 2.66-.39 6.6 1.09 8.75.73 1.06 1.59 2.24 2.73 2.2 1.1-.04 1.52-.71 2.85-.71 1.33 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.34-.9-2.37-3.54ZM14.2 6.32c.61-.74 1.02-1.77.91-2.82-.88.04-1.95.59-2.58 1.33-.56.65-1.06 1.7-.93 2.72.98.08 1.99-.5 2.6-1.23Z",
    ],
  },
};

const WORKER_OS_FLAT_TONES: Record<OsdlWorkerOs, string> = {
  windows: "osdl:text-sky-600 osdl:dark:text-sky-400",
  ubuntu: "osdl:text-orange-600 osdl:dark:text-orange-400",
  linux: "osdl:text-amber-600 osdl:dark:text-amber-400",
  macos: "osdl:text-foreground",
};

export function workerOsFlatTone(os?: OsdlWorkerOs): string {
  return (os && WORKER_OS_FLAT_TONES[os]) || "osdl:text-muted-foreground";
}

export function WorkerOsIcon({
  os,
  className = "osdl:size-4",
}: {
  os?: OsdlWorkerOs;
  className?: string;
}) {
  const glyph = os ? WORKER_OS_GLYPHS[os] : undefined;
  if (!glyph) {
    return <Cpu aria-hidden="true" className={className} />;
  }
  return (
    <svg
      aria-hidden="true"
      viewBox={glyph.viewBox}
      fill="currentColor"
      fillRule="evenodd"
      className={className}
      data-worker-os-icon={os}
    >
      {glyph.paths.map((pathData) => (
        <path key={pathData} d={pathData} />
      ))}
    </svg>
  );
}
