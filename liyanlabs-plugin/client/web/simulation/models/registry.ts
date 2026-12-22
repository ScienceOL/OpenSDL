import type { HardwareModelId } from "../../../shared/core/liveLabSimulation";
import { createEliteEs66Model } from "./eliteEs66";
import { createGenericInstrumentModel } from "./genericInstrument";
import { createJlmQpcrModel } from "./jlmQpcr";
import { createLaiyuXyzPipetteModel } from "./laiyuXyzPipette";
import { createOnvifPtzCameraModel } from "./onvifPtzCamera";
import { createOrbbecGemini335Model } from "./orbbecGemini335";
import { createPrcxiSc9300Model } from "./prcxiSc9300";
import type { HardwareModelInstance } from "./types";

export function createHardwareModel(
  id: HardwareModelId,
): HardwareModelInstance {
  switch (id) {
    case "elite-es66-robot":
      return createEliteEs66Model();
    case "jlm-qpcr":
      return createJlmQpcrModel();
    case "prcxi-sc9300-workstation":
      return createPrcxiSc9300Model();
    case "laiyu-xyz-pipette":
      return createLaiyuXyzPipetteModel();
    case "onvif-ptz-camera":
      return createOnvifPtzCameraModel();
    case "orbbec-gemini-335":
      return createOrbbecGemini335Model();
    case "generic-instrument":
      return createGenericInstrumentModel();
  }
}
