import type {
  OpenSDLCameraChannel,
  OpenSDLCameraFit,
  OpenSDLCameraGuide,
} from "../shared/core/openSDLDashboardLayout";
import type { ResolvedCameraViewPreference } from "../shared/core/cameraViewPreferences";

export function cameraFitClass(fit: OpenSDLCameraFit): string {
  return fit === "cover" ? "osdl:object-cover" : "osdl:object-contain";
}

export function cameraViewportAttributes(
  preference: ResolvedCameraViewPreference,
  activeChannel?: OpenSDLCameraChannel,
) {
  return {
    "data-camera-mirror-x": preference.mirrorX ? "true" : "false",
    "data-camera-flip-y": preference.flipY ? "true" : "false",
    "data-camera-rotation": String(preference.rotation),
    "data-camera-fit": preference.fit,
    "data-camera-guide": preference.guide,
    ...(activeChannel ? { "data-camera-channel": activeChannel } : {}),
  } as const;
}

export function CameraGuideOverlay({
  guide,
}: {
  guide: OpenSDLCameraGuide;
}) {
  if (guide === "none") return null;
  return (
    <svg
      data-slot="camera-guide-overlay"
      data-guide-mode={guide}
      aria-hidden="true"
      viewBox="0 0 300 168.75"
      preserveAspectRatio="none"
      className="osdl:pointer-events-none osdl:absolute osdl:inset-0 osdl:size-full"
    >
      {guide === "grid" ? (
        <g
          stroke="rgba(255, 255, 255, 0.45)"
          strokeWidth="0.75"
          strokeDasharray="3 2"
        >
          <line x1="100" y1="0" x2="100" y2="168.75" />
          <line x1="200" y1="0" x2="200" y2="168.75" />
          <line x1="0" y1="56.25" x2="300" y2="56.25" />
          <line x1="0" y1="112.5" x2="300" y2="112.5" />
        </g>
      ) : (
        <g stroke="rgba(52, 211, 153, 0.72)" strokeWidth="0.85" fill="none">
          <line x1="0" y1="84.375" x2="136" y2="84.375" />
          <line x1="164" y1="84.375" x2="300" y2="84.375" />
          <line x1="150" y1="0" x2="150" y2="70.375" />
          <line x1="150" y1="98.375" x2="150" y2="168.75" />
          <circle cx="150" cy="84.375" r="14" />
          <circle
            cx="150"
            cy="84.375"
            r="2"
            fill="rgba(52, 211, 153, 0.85)"
            stroke="none"
          />
        </g>
      )}
    </svg>
  );
}
