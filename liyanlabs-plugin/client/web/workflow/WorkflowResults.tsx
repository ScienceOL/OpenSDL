import { useTranslation } from "react-i18next";
import type { StepState } from "../../shared/workflow/contract";
import { spectrum } from "../../shared/workflow/presentation";

export function WorkflowResults({ steps }: { steps: StepState[] }) {
  const { t } = useTranslation();
  const points = spectrum(steps).sort((a, b) => a.wavelength - b.wavelength);
  if (!points.length) return null;
  const peak = points.reduce((best, point) =>
    point.absorbance > best.absorbance ? point : best,
  );
  const min = points[0].wavelength - 5;
  const max = points[points.length - 1].wavelength + 5;
  const top = Math.max(0.1, peak.absorbance) * 1.15;
  const x = (nm: number) => 32 + ((nm - min) / (max - min)) * 264;
  const y = (absorbance: number) => 91 - (absorbance / top) * 75;
  return (
    <section
      className="osdl:space-y-3 osdl:border-t osdl:border-border osdl:pt-4"
      aria-label={t("workflow.studio.measurements")}
    >
      <h3 className="osdl:text-sm osdl:font-semibold">
        {t("workflow.studio.measurements")}
      </h3>
      <div className="osdl:grid osdl:grid-cols-2 osdl:gap-3 osdl:text-sm">
        <div>
          <div className="osdl:text-xs osdl:text-muted-foreground">
            {t("workflow.studio.strongest")}
          </div>
          <strong className="osdl:font-mono osdl:text-lg">
            {peak.wavelength} nm
          </strong>
        </div>
        <div>
          <div className="osdl:text-xs osdl:text-muted-foreground">
            {t("workflow.studio.absorbance")}
          </div>
          <strong className="osdl:font-mono osdl:text-lg">
            {peak.absorbance.toFixed(3)} AU
          </strong>
        </div>
      </div>
      <svg
        viewBox="0 0 320 118"
        role="img"
        aria-label={t("workflow.studio.spectrum")}
        className="osdl:w-full osdl:max-w-lg osdl:text-primary"
      >
        <path
          d="M32 10V91H305"
          fill="none"
          stroke="currentColor"
          opacity=".35"
        />
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          points={points
            .map((p) => `${x(p.wavelength)},${y(p.absorbance)}`)
            .join(" ")}
        />
        {points.map((p) => (
          <circle
            key={p.id}
            cx={x(p.wavelength)}
            cy={y(p.absorbance)}
            r="3.5"
            fill="currentColor"
          >
            <title>
              {p.wavelength} nm · {p.absorbance.toFixed(3)} AU
            </title>
          </circle>
        ))}
        <text x="0" y="19" fontSize="9" fill="currentColor">
          AU
        </text>
        <text x="288" y="113" fontSize="9" fill="currentColor">
          nm
        </text>
        <text x="32" y="107" fontSize="9" fill="currentColor">
          {points[0].wavelength}
        </text>
        {points.length > 1 && (
          <text x="265" y="107" fontSize="9" fill="currentColor">
            {points[points.length - 1].wavelength}
          </text>
        )}
      </svg>
    </section>
  );
}
