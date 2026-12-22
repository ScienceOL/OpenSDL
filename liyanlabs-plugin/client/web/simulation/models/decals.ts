import { CanvasTexture, SRGBColorSpace } from "three";

export interface CanvasSurface {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
}

export interface JlmScreenState {
  temperatureC?: number;
  running?: boolean;
  online?: boolean;
  statusText?: string;
}

export interface JlmScreenController {
  texture: CanvasTexture | null;
  update(state: JlmScreenState): void;
  dispose(): void;
}

export function createCanvasSurface(
  width: number,
  height: number,
): CanvasSurface | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext("2d");
  } catch {
    return null;
  }
  if (!context) return null;
  return { canvas, context };
}

export function finalizeTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function drawWarningTriangle(
  context: CanvasRenderingContext2D,
  centerX: number,
  topY: number,
  size: number,
  fillHex: string,
  strokeHex: string,
  glyphHex: string,
): void {
  const halfWidth = size * 0.56;
  const bottomY = topY + size;
  context.fillStyle = fillHex;
  context.beginPath();
  context.moveTo(centerX, topY);
  context.lineTo(centerX + halfWidth, bottomY);
  context.lineTo(centerX - halfWidth, bottomY);
  context.closePath();
  context.fill();
  context.strokeStyle = strokeHex;
  context.lineWidth = Math.max(2, size * 0.085);
  context.stroke();

  context.fillStyle = glyphHex;
  const barWidth = Math.max(2.5, size * 0.11);
  context.fillRect(
    centerX - barWidth / 2,
    topY + size * 0.34,
    barWidth,
    size * 0.34,
  );
  context.beginPath();
  context.arc(centerX, topY + size * 0.81, barWidth * 0.65, 0, Math.PI * 2);
  context.fill();
}

export function createEliteNameplateTexture(
  modelCode = "EC66-6-914",
): CanvasTexture | null {
  const surface = createCanvasSurface(1024, 512);
  if (!surface) return null;
  const { canvas, context } = surface;

  const metallicGradient = context.createLinearGradient(0, 0, 1024, 512);
  metallicGradient.addColorStop(0, "#d6dde6");
  metallicGradient.addColorStop(0.45, "#f0f4f8");
  metallicGradient.addColorStop(0.75, "#dfe6ee");
  metallicGradient.addColorStop(1, "#bec8d4");
  context.fillStyle = metallicGradient;
  context.fillRect(0, 0, 1024, 512);

  context.strokeStyle = "#243041";
  context.lineWidth = 8;
  context.strokeRect(14, 14, 996, 484);
  context.strokeStyle = "#94a3b8";
  context.lineWidth = 2;
  context.strokeRect(24, 24, 976, 464);

  const rivetCenters: readonly [number, number][] = [
    [42, 42],
    [982, 42],
    [42, 470],
    [982, 470],
  ];
  for (const [rivetX, rivetY] of rivetCenters) {
    context.fillStyle = "#64748b";
    context.beginPath();
    context.arc(rivetX, rivetY, 10, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#e2e8f0";
    context.beginPath();
    context.arc(rivetX - 2, rivetY - 2, 5, 0, Math.PI * 2);
    context.fill();
  }

  const bannerGradient = context.createLinearGradient(64, 34, 960, 134);
  bannerGradient.addColorStop(0, "#1557be");
  bannerGradient.addColorStop(1, "#1e6ee5");
  context.fillStyle = bannerGradient;
  context.fillRect(64, 34, 896, 104);

  context.fillStyle = "#ffffff";
  context.font = "700 54px sans-serif";
  context.fillText("ELITE ROBOTS", 92, 106);

  const seriesLabel = modelCode.split("-")[0] || modelCode;
  context.fillStyle = "#dbeafe";
  context.font = "700 34px monospace";
  context.fillText(`${seriesLabel}  6-AXIS COBOT`, 576, 100);

  const specRows: readonly [string, string][] = [
    ["MODEL", `${modelCode}  REV C`],
    ["PAYLOAD / REACH", "6.0 kg   |   914 mm"],
    ["REPEATABILITY", "+/- 0.03 mm   IP54"],
    ["ELECTRICAL", "48V DC   15A MAX   650W"],
  ];
  for (let rowIndex = 0; rowIndex < specRows.length; rowIndex += 1) {
    const lineY = 198 + rowIndex * 56;
    context.fillStyle = "#475569";
    context.font = "700 24px monospace";
    context.fillText(specRows[rowIndex][0], 64, lineY);
    context.fillStyle = "#0f172a";
    context.font = "700 26px monospace";
    context.fillText(specRows[rowIndex][1], 332, lineY);
    context.fillStyle = "rgba(51, 65, 85, 0.28)";
    context.fillRect(62, lineY + 16, 658, 2);
  }

  drawWarningTriangle(context, 854, 184, 152, "#f59e0b", "#111827", "#111827");

  context.fillStyle = "#0f172a";
  for (let barIndex = 0; barIndex < 38; barIndex += 1) {
    const barWidth = barIndex % 4 === 0 ? 8 : barIndex % 2 === 0 ? 5 : 3;
    context.fillRect(64 + barIndex * 13, 412, barWidth, 48);
  }
  context.font = "700 24px monospace";
  context.fillText("CE   ISO 10218-1   ISO/TS 15066", 574, 446);

  return finalizeTexture(canvas);
}

function drawJlmScreen(
  context: CanvasRenderingContext2D,
  state: JlmScreenState,
): void {
  const online = state.online ?? true;
  const running = state.running ?? false;
  const temperature =
    typeof state.temperatureC === "number" &&
    Number.isFinite(state.temperatureC)
      ? state.temperatureC
      : 25.0;
  const badgeText = !online
    ? "OFFLINE"
    : running
      ? "CYCLING"
      : state.statusText?.slice(0, 12).toUpperCase() || "STANDBY";

  context.fillStyle = "#08101c";
  context.fillRect(0, 0, 1024, 640);

  const headerGradient = context.createLinearGradient(0, 0, 1024, 96);
  headerGradient.addColorStop(0, "#101e33");
  headerGradient.addColorStop(1, "#162a47");
  context.fillStyle = headerGradient;
  context.fillRect(0, 0, 1024, 96);
  context.fillStyle = "#1e3a5f";
  context.fillRect(0, 94, 1024, 3);

  context.fillStyle = "#f1f5f9";
  context.font = "700 36px sans-serif";
  context.fillText("JLM QX96M", 36, 61);

  context.fillStyle = "#94a3b8";
  context.font = "600 24px monospace";
  context.fillText("96-WELL REAL-TIME qPCR", 268, 60);

  const pillColor = !online ? "#475569" : running ? "#0284c7" : "#059669";
  context.fillStyle = pillColor;
  context.fillRect(764, 22, 224, 52);
  context.strokeStyle = "rgba(255, 255, 255, 0.25)";
  context.lineWidth = 2;
  context.strokeRect(764, 22, 224, 52);
  context.fillStyle = "#ffffff";
  context.font = "700 26px monospace";
  context.fillText(badgeText, 792, 57);

  context.fillStyle = "#0e1c2f";
  context.fillRect(36, 124, 356, 242);
  context.strokeStyle = "#1e3a5f";
  context.lineWidth = 3;
  context.strokeRect(36, 124, 356, 242);

  context.fillStyle = "#94a3b8";
  context.font = "700 24px monospace";
  context.fillText("BLOCK TEMPERATURE", 60, 168);

  context.fillStyle = temperature >= 50 ? "#fbbf24" : "#38bdf8";
  context.font = "700 84px monospace";
  context.fillText(`${temperature.toFixed(1)}`, 58, 282);
  context.font = "700 36px monospace";
  context.fillText("°C", 308, 244);

  context.fillStyle = "#64748b";
  context.font = "600 22px monospace";
  context.fillText("LID 105.0°C  |  FAM/VIC", 58, 338);

  context.fillStyle = "#0c1727";
  context.fillRect(420, 124, 568, 376);
  context.strokeStyle = "#1e3a5f";
  context.lineWidth = 3;
  context.strokeRect(420, 124, 568, 376);

  context.strokeStyle = "rgba(148, 163, 184, 0.18)";
  context.lineWidth = 2;
  for (let gridRow = 1; gridRow <= 4; gridRow += 1) {
    const lineY = 124 + gridRow * 75;
    context.beginPath();
    context.moveTo(420, lineY);
    context.lineTo(988, lineY);
    context.stroke();
  }
  for (let gridCol = 1; gridCol <= 5; gridCol += 1) {
    const lineX = 420 + gridCol * 94;
    context.beginPath();
    context.moveTo(lineX, 124);
    context.lineTo(lineX, 500);
    context.stroke();
  }

  const profilePoints: readonly [number, number][] = [
    [442, 456],
    [496, 206],
    [608, 206],
    [664, 362],
    [776, 362],
    [826, 268],
    [926, 268],
    [966, 424],
  ];
  context.strokeStyle = running ? "#38bdf8" : "#34d399";
  context.lineWidth = 7;
  context.beginPath();
  for (let pointIndex = 0; pointIndex < profilePoints.length; pointIndex += 1) {
    const [pointX, pointY] = profilePoints[pointIndex];
    if (pointIndex === 0) {
      context.moveTo(pointX, pointY);
    } else {
      context.lineTo(pointX, pointY);
    }
  }
  context.stroke();

  const fluorCurves: readonly { color: string; offsetY: number }[] = [
    { color: "#38bdf8", offsetY: 0 },
    { color: "#34d399", offsetY: 36 },
    { color: "#fbbf24", offsetY: 72 },
  ];
  for (const curve of fluorCurves) {
    context.strokeStyle = curve.color;
    context.lineWidth = 3.5;
    context.beginPath();
    context.moveTo(442, 476 - curve.offsetY * 0.15);
    context.quadraticCurveTo(
      680,
      468 - curve.offsetY * 0.25,
      964,
      174 + curve.offsetY,
    );
    context.stroke();
  }

  context.fillStyle = "#0e1c2f";
  context.fillRect(36, 392, 356, 108);
  context.strokeStyle = "#1e3a5f";
  context.lineWidth = 3;
  context.strokeRect(36, 392, 356, 108);
  context.fillStyle = "#cbd5e1";
  context.font = "700 24px monospace";
  context.fillText("STAGE  95 / 60 / 72", 58, 438);
  context.fillStyle = "#38bdf8";
  context.fillText("CYCLE  24 / 40", 58, 478);

  context.fillStyle = "#132238";
  context.fillRect(36, 530, 952, 74);
  context.strokeStyle = "#1e3a5f";
  context.lineWidth = 2;
  context.strokeRect(36, 530, 952, 74);
  context.fillStyle = "#94a3b8";
  context.font = "600 24px monospace";
  context.fillText("TRAY MOTOR READY   |   OPTICS 4-CH   |   LAB 516", 64, 576);
}

function jlmScreenSignature(state: JlmScreenState): string {
  const tempKey =
    typeof state.temperatureC === "number" &&
    Number.isFinite(state.temperatureC)
      ? state.temperatureC.toFixed(1)
      : "default";
  return `${state.online ?? true}|${state.running ?? false}|${tempKey}|${state.statusText ?? ""}`;
}

export function createJlmScreenController(
  initialState: JlmScreenState = {},
): JlmScreenController {
  const surface = createCanvasSurface(1024, 640);
  if (!surface) {
    return {
      texture: null,
      update() {},
      dispose() {},
    };
  }
  const { canvas, context } = surface;
  let lastSignature = jlmScreenSignature(initialState);
  let disposed = false;
  drawJlmScreen(context, initialState);
  const texture = finalizeTexture(canvas);

  return {
    texture,
    update(state: JlmScreenState) {
      if (disposed) return;
      const signature = jlmScreenSignature(state);
      if (signature === lastSignature) return;
      lastSignature = signature;
      drawJlmScreen(context, state);
      texture.needsUpdate = true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      texture.dispose();
    },
  };
}

export function createOrbbecFaceplateTexture(): CanvasTexture | null {
  const surface = createCanvasSurface(1024, 256);
  if (!surface) return null;
  const { canvas, context } = surface;

  const visorGradient = context.createLinearGradient(0, 0, 0, 256);
  visorGradient.addColorStop(0, "#151a24");
  visorGradient.addColorStop(0.5, "#0b0f17");
  visorGradient.addColorStop(1, "#121720");
  context.fillStyle = visorGradient;
  context.fillRect(0, 0, 1024, 256);

  context.strokeStyle = "#384354";
  context.lineWidth = 6;
  context.strokeRect(10, 10, 1004, 236);
  context.strokeStyle = "#1e2634";
  context.lineWidth = 2;
  context.strokeRect(20, 20, 984, 216);

  context.fillStyle = "#e2e8f0";
  context.font = "700 32px sans-serif";
  context.fillText("ORBBEC", 40, 56);

  context.fillStyle = "#94a3b8";
  context.font = "600 24px monospace";
  context.fillText("GEMINI 335  ACTIVE STEREO", 614, 56);

  const apertures: readonly {
    centerX: number;
    outerRadius: number;
    coating: string;
  }[] = [
    { centerX: 176, outerRadius: 54, coating: "#1e3a5f" },
    { centerX: 428, outerRadius: 48, coating: "#1e4b4f" },
    { centerX: 588, outerRadius: 44, coating: "#3b1d4a" },
    { centerX: 848, outerRadius: 54, coating: "#1e3a5f" },
  ];
  for (const aperture of apertures) {
    context.strokeStyle = "#475569";
    context.lineWidth = 6;
    context.beginPath();
    context.arc(aperture.centerX, 148, aperture.outerRadius, 0, Math.PI * 2);
    context.stroke();

    context.fillStyle = "#05070c";
    context.beginPath();
    context.arc(
      aperture.centerX,
      148,
      aperture.outerRadius - 10,
      0,
      Math.PI * 2,
    );
    context.fill();

    context.strokeStyle = aperture.coating;
    context.lineWidth = 5;
    context.beginPath();
    context.arc(
      aperture.centerX,
      148,
      aperture.outerRadius - 18,
      0,
      Math.PI * 2,
    );
    context.stroke();

    context.fillStyle = "rgba(186, 230, 253, 0.35)";
    context.beginPath();
    context.arc(
      aperture.centerX - aperture.outerRadius * 0.24,
      148 - aperture.outerRadius * 0.24,
      8,
      0,
      Math.PI * 2,
    );
    context.fill();
  }

  return finalizeTexture(canvas);
}

export function createGenericOledTexture(): CanvasTexture | null {
  const surface = createCanvasSurface(512, 256);
  if (!surface) return null;
  const { canvas, context } = surface;

  context.fillStyle = "#07101a";
  context.fillRect(0, 0, 512, 256);

  context.strokeStyle = "#1e3a5f";
  context.lineWidth = 4;
  context.strokeRect(10, 10, 492, 236);

  context.fillStyle = "#0d1c2e";
  context.fillRect(14, 14, 484, 52);

  context.fillStyle = "#38bdf8";
  context.font = "700 26px monospace";
  context.fillText("OPENSDL NODE", 30, 49);

  context.fillStyle = "#10b981";
  context.beginPath();
  context.arc(468, 40, 10, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = "rgba(56, 189, 248, 0.14)";
  context.lineWidth = 2;
  for (let rowIndex = 1; rowIndex <= 3; rowIndex += 1) {
    const lineY = 74 + rowIndex * 34;
    context.beginPath();
    context.moveTo(28, lineY);
    context.lineTo(484, lineY);
    context.stroke();
  }

  context.strokeStyle = "#22d3ee";
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(32, 168);
  context.lineTo(106, 144);
  context.lineTo(180, 178);
  context.lineTo(264, 106);
  context.lineTo(352, 130);
  context.lineTo(472, 92);
  context.stroke();

  context.fillStyle = "#94a3b8";
  context.font = "600 22px monospace";
  context.fillText("READY   |   TELEMETRY NOMINAL", 30, 224);

  return finalizeTexture(canvas);
}
