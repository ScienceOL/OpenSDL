import type { ReactElement } from "react";
import {
  normalizeLaboratoryIcon,
  type LaboratoryIcon,
} from "../shared/contract";

function renderEmblemContent(icon: LaboratoryIcon): ReactElement {
  switch (icon) {
    case "flask":
      return (
        <>
          <path
            d="M7.2 14h9.6l2.65 4.65A1.5 1.5 0 0 1 18.15 20.9H5.85a1.5 1.5 0 0 1-1.3-2.25Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path
            d="M9 3.25h6"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <path
            d="M10 3.25v5.6L4.55 18.65A1.5 1.5 0 0 0 5.85 20.9h12.3a1.5 1.5 0 0 0 1.3-2.25L14 8.85v-5.6"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M7.2 14c1.6-.6 3.1.6 4.8 0s3.2-.6 4.8 0"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <path
            d="M14.8 11.4h1.1"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeOpacity="0.7"
          />
          <circle cx="10.2" cy="17.5" r="0.95" fill="currentColor" />
          <circle
            cx="14.1"
            cy="16.35"
            r="0.65"
            fill="currentColor"
            fillOpacity="0.85"
          />
        </>
      );
    case "microscope":
      return (
        <>
          <path
            d="M6.5 20.75v-1.85a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1.85Z"
            fill="currentColor"
            fillOpacity="0.16"
          />
          <path
            d="M7.45 4.75 10.35 3.1l3.65 6.32-2.9 1.66Z"
            fill="currentColor"
            fillOpacity="0.2"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M6.5 14.5h5v1.35h-5Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path
            d="M4.5 20.75h15M6.5 20.75v-1.85a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1.85"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M5.25 14.5h7.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          <path
            d="M14.75 17.9v-3.4a5.25 5.25 0 0 0-3-4.75"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <path
            d="M10.8 10.95 12.65 9.9l.85 1.45-1.85 1.05Z"
            fill="currentColor"
            fillOpacity="0.24"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <circle
            cx="14.75"
            cy="11.75"
            r="1.6"
            fill="currentColor"
            fillOpacity="0.2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="14.75" cy="11.75" r="0.55" fill="currentColor" />
        </>
      );
    case "atom":
      return (
        <>
          <circle
            cx="12"
            cy="12"
            r="3.4"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <ellipse
            cx="12"
            cy="12"
            rx="9.25"
            ry="3.75"
            stroke="currentColor"
            strokeWidth="1.55"
          />
          <ellipse
            cx="12"
            cy="12"
            rx="9.25"
            ry="3.75"
            transform="rotate(60 12 12)"
            stroke="currentColor"
            strokeWidth="1.55"
          />
          <ellipse
            cx="12"
            cy="12"
            rx="9.25"
            ry="3.75"
            transform="rotate(-60 12 12)"
            stroke="currentColor"
            strokeWidth="1.55"
          />
          <circle cx="12" cy="12" r="1.6" fill="currentColor" />
          <circle cx="19.9" cy="10.1" r="1.15" fill="currentColor" />
          <circle cx="4.1" cy="13.9" r="1.15" fill="currentColor" />
        </>
      );
    case "dna":
      return (
        <>
          <path
            d="M12 7.65C14.8 8.9 16.75 10.1 16.75 12C16.75 13.9 14.8 15.1 12 16.35C9.2 15.1 7.25 13.9 7.25 12C7.25 10.1 9.2 8.9 12 7.65Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path
            d="M8.2 5.1h7.6M8.1 10.2h7.8M8.1 13.8h7.8M8.2 18.9h7.6"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeOpacity="0.8"
          />
          <path
            d="M7.25 3.25C7.25 7.4 16.75 7.85 16.75 12C16.75 16.15 7.25 16.6 7.25 20.75"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <path
            d="M16.75 3.25C16.75 7.4 7.25 7.85 7.25 12C7.25 16.15 16.75 16.6 16.75 20.75"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <circle cx="7.25" cy="3.25" r="0.85" fill="currentColor" />
          <circle cx="16.75" cy="3.25" r="0.85" fill="currentColor" />
          <circle cx="7.25" cy="20.75" r="0.85" fill="currentColor" />
          <circle cx="16.75" cy="20.75" r="0.85" fill="currentColor" />
        </>
      );
    case "cpu":
      return (
        <>
          <rect
            x="6"
            y="6"
            width="12"
            height="12"
            rx="2"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.65"
          />
          <rect
            x="9.25"
            y="9.25"
            width="5.5"
            height="5.5"
            rx="0.9"
            fill="currentColor"
            fillOpacity="0.24"
            stroke="currentColor"
            strokeWidth="1.45"
          />
          <circle cx="10.75" cy="10.75" r="0.65" fill="currentColor" />
          <path
            d="M9 3.25v2.75M12 3.25v2.75M15 3.25v2.75M9 18v2.75M12 18v2.75M15 18v2.75M3.25 9h2.75M3.25 12h2.75M3.25 15h2.75M18 9h2.75M18 12h2.75M18 15h2.75"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
        </>
      );
    case "bot":
      return (
        <>
          <path
            d="M12 3.75v2.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <circle cx="12" cy="3.25" r="1.05" fill="currentColor" />
          <rect
            x="4.75"
            y="6.25"
            width="14.5"
            height="11.25"
            rx="2.75"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.65"
          />
          <rect
            x="7.25"
            y="9"
            width="9.5"
            height="4.25"
            rx="1.35"
            fill="currentColor"
            fillOpacity="0.22"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <circle cx="9.85" cy="11.15" r="0.95" fill="currentColor" />
          <circle cx="14.15" cy="11.15" r="0.95" fill="currentColor" />
          <path
            d="M9.5 15.25h5M2.75 10v3.75M21.25 10v3.75M8.75 17.5v1.6a1.1 1.1 0 0 0 1.1 1.1h4.3a1.1 1.1 0 0 0 1.1-1.1v-1.6"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case "beaker":
      return (
        <>
          <path
            d="M6.25 12.25h11.5v6.5a2 2 0 0 1-2 2h-7.5a2 2 0 0 1-2-2Z"
            fill="currentColor"
            fillOpacity="0.2"
          />
          <path
            d="M4.5 4.25h14.5l-1.25 1.75v12.75a2 2 0 0 1-2 2h-7.5a2 2 0 0 1-2-2V6.35L4.5 4.25Z"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M6.25 12.25c1.9-.55 3.85.55 5.75 0s3.85-.55 5.75 0"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <path
            d="M6.25 8.6h2.35M6.25 11.75h1.75M6.25 14.85h2.55M6.25 17.75h1.75"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeOpacity="0.75"
          />
        </>
      );
    case "test_tube":
      return (
        <>
          <path
            d="M6.9 13.5H15.66L10.88 18.28a3.1 3.1 0 0 1-4.38-4.38Z"
            fill="currentColor"
            fillOpacity="0.22"
          />
          <path
            d="M6.9 13.5h8.76"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <path
            d="M14.2 3.4l6.4 6.4"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <path
            d="M15.6 4.8 6.5 13.9a3.1 3.1 0 1 0 4.38 4.38l9.1-9.1"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12.75 7.65 14 8.9M10.6 9.8l1.25 1.25"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeOpacity="0.75"
          />
          <circle cx="9.15" cy="16.25" r="0.85" fill="currentColor" />
        </>
      );
  }
}

export function LaboratoryPresetEmblem({
  icon,
  className,
}: {
  readonly icon?: string;
  readonly className?: string;
}) {
  const preset = normalizeLaboratoryIcon(icon);
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      data-emblem={preset}
      className={className}
    >
      {renderEmblemContent(preset)}
    </svg>
  );
}
