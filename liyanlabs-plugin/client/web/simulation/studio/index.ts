export {
  DEFAULT_STUDIO_BOUNDS,
  computeBoundsFromRoom,
  computeShadowFrustum,
  resolveQualityBudget,
  resolveStudioPresetConfig,
  type CreviceGtaoBudget,
  type FittedShadowFrustum,
  type QualityBudget,
  type RenderQuality,
  type StudioBackdropPalette,
  type StudioBounds,
  type StudioEnvironmentDomePalette,
  type StudioLightSpec,
  type StudioLightingRecipe,
  type StudioPreset,
  type StudioPresetConfig,
  type StudioSoftboxId,
  type StudioSoftboxSpec,
  type StudioToneMappingConfig,
  type Vec3Tuple,
} from "./studioConfig";
export {
  createStudioMaterialSet,
  updateMaterialSetAnisotropy,
  type StudioMaterialSet,
  type StudioMaterialSetOptions,
} from "./studio516Materials";
export { enhanceGltfMaterials } from "./gltfMaterialCalibration";
export {
  createIndustrialTexture,
  createIndustrialTexturePair,
  type IndustrialFinish,
  type IndustrialTextureChannel,
  type IndustrialTexturePair,
} from "./industrialTextures";
export {
  StudioEnvironment,
  bakeStudioEnvironment,
  createStudioSoftboxScene,
  useStudioEnvironment,
  type SoftboxRigHandle,
  type StudioEnvironmentProps,
} from "./studioEnvironment";
export {
  StudioCyclorama,
  buildStudioCycloramaGroup,
  type StudioCycloramaProps,
} from "./StudioCyclorama";
export { StudioLighting, type StudioLightingProps } from "./StudioLighting";
export {
  BenchContactShadows,
  CONTACT_SHADOW_EXCLUDED_USER_DATA,
  bakeRoomContactShadows,
  buildRoomContactShadowPlanes,
  createContactShadowBaker,
  resolveContactShadowAppearance,
  withContactShadowOverlaysHidden,
  type BenchContactShadowsProps,
  type ContactShadowBakerHandle,
  type ContactShadowPlaneSpec,
} from "./BenchContactShadows";
export {
  STUDIO_516_DIMENSIONS,
  STUDIO_516_ROOM_BOUNDS,
  Studio516Bench,
  Studio516BenchGroup,
  buildStudio516BenchGroup,
  type Studio516BenchProps,
} from "./Studio516Bench";
