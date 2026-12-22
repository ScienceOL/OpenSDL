import {
  laboratoryDeviceIdentity,
  laboratoryDeviceTile,
} from "../shared/core/laboratoryDeviceIdentity";
import type { LaboratoryEntry } from "../shared/core/laboratoryDevices";

export function LaboratoryDeviceMark({
  entry,
  className = "",
}: {
  entry?: LaboratoryEntry;
  className?: string;
}) {
  const identity = laboratoryDeviceIdentity(entry);
  const manufacturer =
    identity.kind === "manufacturer" ? identity.manufacturer : undefined;
  const background = manufacturer
    ? manufacturer.darkBackground
      ? "osdl:bg-neutral-950"
      : "osdl:bg-white"
    : "osdl:bg-muted";

  return (
    <span
      aria-hidden="true"
      data-device-mark="tile"
      className={`osdl:grid osdl:shrink-0 osdl:place-items-center osdl:rounded-sm ${background} ${className}`}
      style={{
        width: laboratoryDeviceTile.width,
        height: laboratoryDeviceTile.height,
      }}
    >
      {manufacturer && typeof manufacturer.mark === "string" && (
        <img
          src={manufacturer.mark}
          alt=""
          title={manufacturer.name}
          className="osdl:h-7 osdl:w-full osdl:object-contain osdl:px-0.5"
        />
      )}
      {identity.kind === "glyph" && typeof identity.glyph === "string" && (
        <img
          src={identity.glyph}
          alt=""
          width={laboratoryDeviceTile.glyph}
          height={laboratoryDeviceTile.glyph}
          className="osdl:dark:invert"
        />
      )}
      {identity.kind === "axis" && (
        <b className="osdl:font-mono osdl:text-lg osdl:font-bold osdl:leading-none">
          {identity.axis}
        </b>
      )}
    </span>
  );
}
