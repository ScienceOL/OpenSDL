export const laboratoryIcons = [
  "flask",
  "microscope",
  "atom",
  "dna",
  "cpu",
  "bot",
  "beaker",
  "test_tube",
] as const;

export type LaboratoryIcon = (typeof laboratoryIcons)[number];

export const MAX_CUSTOM_LABORATORY_ICON_BYTES = 24 * 1024;
export const MAX_CUSTOM_LABORATORY_ICON_DATA_URL_BYTES = 32_800;

type CustomLaboratoryIconFormat = "png" | "webp" | "jpeg";
export type CustomLaboratoryIconDataUrl =
  `data:image/${CustomLaboratoryIconFormat};base64,${string}`;

const CUSTOM_ICON_PREFIXES: readonly {
  readonly format: CustomLaboratoryIconFormat;
  readonly prefix: string;
  readonly minDecodedBytes: number;
}[] = [
  {
    format: "png",
    prefix: "data:image/png;base64,",
    minDecodedBytes: 8,
  },
  {
    format: "webp",
    prefix: "data:image/webp;base64,",
    minDecodedBytes: 12,
  },
  {
    format: "jpeg",
    prefix: "data:image/jpeg;base64,",
    minDecodedBytes: 3,
  },
];

function decodeBase64Sextet(codeUnit: number): number {
  if (codeUnit >= 65 && codeUnit <= 90) return codeUnit - 65;
  if (codeUnit >= 97 && codeUnit <= 122) return codeUnit - 71;
  if (codeUnit >= 48 && codeUnit <= 57) return codeUnit + 4;
  if (codeUnit === 43) return 62;
  if (codeUnit === 47) return 63;
  return -1;
}

function matchesMagicBytes(
  format: CustomLaboratoryIconFormat,
  header: Uint8Array,
): boolean {
  if (format === "png") {
    return (
      header.length >= 8 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47 &&
      header[4] === 0x0d &&
      header[5] === 0x0a &&
      header[6] === 0x1a &&
      header[7] === 0x0a
    );
  }
  if (format === "jpeg") {
    return (
      header.length >= 3 &&
      header[0] === 0xff &&
      header[1] === 0xd8 &&
      header[2] === 0xff
    );
  }
  return (
    header.length >= 12 &&
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    header[8] === 0x57 &&
    header[9] === 0x45 &&
    header[10] === 0x42 &&
    header[11] === 0x50
  );
}

export function isCustomLaboratoryIcon(
  icon?: string | null,
): icon is CustomLaboratoryIconDataUrl {
  if (
    typeof icon !== "string" ||
    icon.length === 0 ||
    icon.length > MAX_CUSTOM_LABORATORY_ICON_DATA_URL_BYTES
  ) {
    return false;
  }
  const matched = CUSTOM_ICON_PREFIXES.find((entry) =>
    icon.startsWith(entry.prefix),
  );
  if (!matched) {
    return false;
  }
  const payloadStart = matched.prefix.length;
  const payloadLength = icon.length - payloadStart;
  if (payloadLength === 0 || payloadLength % 4 !== 0) {
    return false;
  }
  const lastCode = icon.charCodeAt(icon.length - 1);
  const secondLastCode = icon.charCodeAt(icon.length - 2);
  const padding = lastCode === 61 ? (secondLastCode === 61 ? 2 : 1) : 0;
  const decodedBytes = (payloadLength * 3) / 4 - padding;
  if (
    decodedBytes < matched.minDecodedBytes ||
    decodedBytes > MAX_CUSTOM_LABORATORY_ICON_BYTES
  ) {
    return false;
  }
  const nonPaddingEnd = icon.length - padding;
  for (let offset = payloadStart; offset < nonPaddingEnd; offset += 1) {
    if (decodeBase64Sextet(icon.charCodeAt(offset)) < 0) {
      return false;
    }
  }
  if (padding === 1) {
    const thirdSextet = decodeBase64Sextet(icon.charCodeAt(icon.length - 2));
    if ((thirdSextet & 0x03) !== 0) {
      return false;
    }
  } else if (padding === 2) {
    const secondSextet = decodeBase64Sextet(icon.charCodeAt(icon.length - 3));
    if ((secondSextet & 0x0f) !== 0) {
      return false;
    }
  }
  const headerLength = Math.min(12, decodedBytes);
  const header = new Uint8Array(headerLength);
  let writeIndex = 0;
  for (
    let quartetStart = payloadStart;
    writeIndex < headerLength;
    quartetStart += 4
  ) {
    const firstSextet = decodeBase64Sextet(icon.charCodeAt(quartetStart));
    const secondSextet = decodeBase64Sextet(icon.charCodeAt(quartetStart + 1));
    header[writeIndex] = (firstSextet << 2) | (secondSextet >> 4);
    writeIndex += 1;
    if (writeIndex >= headerLength) break;
    const thirdSextet = decodeBase64Sextet(icon.charCodeAt(quartetStart + 2));
    header[writeIndex] = ((secondSextet & 0x0f) << 4) | (thirdSextet >> 2);
    writeIndex += 1;
    if (writeIndex >= headerLength) break;
    const fourthSextet = decodeBase64Sextet(icon.charCodeAt(quartetStart + 3));
    header[writeIndex] = ((thirdSextet & 0x03) << 6) | fourthSextet;
    writeIndex += 1;
  }
  return matchesMagicBytes(matched.format, header);
}

export function normalizeLaboratoryIcon(icon?: string): LaboratoryIcon {
  if (icon && (laboratoryIcons as readonly string[]).includes(icon)) {
    return icon as LaboratoryIcon;
  }
  return "flask";
}

export function normalizeLaboratoryIconValue(icon?: string | null): string {
  if (typeof icon !== "string") {
    return "flask";
  }
  if (isCustomLaboratoryIcon(icon)) {
    return icon;
  }
  return normalizeLaboratoryIcon(icon.trim());
}
