import { readAsset, assetUrl } from "../assets";
import {
  EquirectangularReflectionMapping,
  LinearSRGBColorSpace,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Texture,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";
import { z } from "zod";
import {
  bindBakedIndirectPolicy,
  LaboratoryPartInstance,
  type LaboratoryLightingPolicy,
} from "./laboratoryMaterialPolicy";
import { disposeAsset } from "./simulationAssetResources";

const parts = [
  "loading_top",
  "loading_base",
  "preparation_top",
  "preparation_base",
  "reaction_top",
  "reaction_base",
  "analysis_top",
  "analysis_base",
  "support_top",
  "support_base",
  "glassware",
  "rear_wall",
  "side_wall",
  "floor",
  "ceiling_structure",
  "exterior",
  "ceiling_panel",
  "instrument_heater",
  "instrument_stirrer",
  "instrument_probe",
  "instrument_valve",
  "instrument_generic",
  "agv_body",
  "agv_deck",
  "agv_columns",
] as const;
export type LaboratoryPart = (typeof parts)[number];
export type LaboratoryKit = {
  clonePart(
    part: LaboratoryPart,
    policy?: LaboratoryLightingPolicy,
  ): LaboratoryPartInstance;
  environment: Texture;
  dispose(): void;
};

const filename = z.string().regex(/^[a-zA-Z0-9_.-]+$/);
const manifestSchema = z
  .object({
    schemaVersion: z.literal(2),
    groups: z
      .array(z.enum(parts))
      .length(parts.length)
      .refine((groups) => new Set(groups).size === parts.length),
    files: z.array(
      z.object({
        path: filename,
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        bytes: z.number().int().positive(),
      }),
    ),
    lightmaps: z.array(
      z.object({
        material: z.string().min(1),
        path: filename,
        channel: z.literal(1),
        intensity: z.number().finite().positive(),
      }),
    ),
    environment: filename,
    bakeScene: z.object({
      recipeSha256: z.string().regex(/^[a-f0-9]{64}$/),
      passes: z.object({
        direct: z.literal(false),
        indirect: z.literal(true),
        color: z.literal(false),
      }),
      receiverVisibility: z.literal("all-static-roots"),
      movingGeometry: z.literal("excluded"),
      numericConvention: z.literal("three-linear-irradiance"),
      worldRadiance: z.literal(0),
      diffuserDiffuse: z.literal(false),
    }),
  })
  .superRefine((manifest, context) => {
    const files = new Set(manifest.files.map((entry) => entry.path));
    const rootNames = new Set<string>(parts);
    for (const entry of manifest.lightmaps) {
      const owner = entry.material.split("__")[0];
      if (!rootNames.has(owner) || entry.path !== `${owner}.exr`)
        context.addIssue({
          code: "custom",
          message: "Invalid laboratory atlas ownership",
        });
    }
    if (
      files.size !== manifest.files.length ||
      !files.has("kit.glb") ||
      !files.has(manifest.environment) ||
      manifest.lightmaps.some((entry) => !files.has(entry.path)) ||
      new Set(manifest.lightmaps.map((entry) => entry.material)).size !==
        manifest.lightmaps.length
    )
      context.addIssue({
        code: "custom",
        message: "Incomplete laboratory lightmap/file manifest",
      });
  });

/** One scene owns this load. Clones share GPU data and must never dispose it. */
export async function loadLaboratoryKit(
  signal?: AbortSignal,
): Promise<LaboratoryKit> {
  const base = "laboratory/photoreal/";
  const manifest = manifestSchema.parse(
    JSON.parse(
      new TextDecoder().decode(
        (await readAsset(`${base}manifest.json`, signal)).bytes,
      ),
    ),
  );
  const paths = [
    ...new Set([
      manifest.environment,
      ...manifest.lightmaps.map((entry) => entry.path),
    ]),
  ];
  const loader = new EXRLoader();
  // Wait for all IO, even on failure, so no late texture escapes its owner.
  const [modelResults, imageResults] = await Promise.all([
    Promise.allSettled([
      assetUrl(`${base}kit.glb`, signal).then((url) =>
        new GLTFLoader().loadAsync(url),
      ),
    ]),
    Promise.allSettled(
      paths.map((path) =>
        assetUrl(`${base}${path}`, signal).then((url) => loader.loadAsync(url)),
      ),
    ),
  ]);
  const modelResult = modelResults[0];
  const textures = new Map<string, Texture>();
  imageResults.forEach((result, index) => {
    if (result.status === "fulfilled") textures.set(paths[index], result.value);
  });
  const model = modelResult.status === "fulfilled" ? modelResult.value : null;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    const unattached = new Set(textures.values());
    model?.scenes.forEach((scene) =>
      scene.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        for (const material of Array.isArray(node.material)
          ? node.material
          : [node.material])
          for (const value of Object.values(material))
            if (value instanceof Texture) unattached.delete(value);
      }),
    );
    if (model) disposeAsset(...model.scenes);
    unattached.forEach((texture) => texture.dispose());
  };
  try {
    if (!model || textures.size !== paths.length)
      throw new Error("Laboratory geometry or lightmap unavailable");
    const roots = new Map<LaboratoryPart, Object3D>();
    for (const name of parts) {
      const root = model.scene.getObjectByName(name);
      if (
        !root ||
        root instanceof Mesh ||
        !root.getObjectByProperty("isMesh", true)
      )
        throw new Error(`Missing laboratory group: ${name}`);
      roots.set(name, root);
    }
    const entries = new Map(
      manifest.lightmaps.map((entry) => [entry.material, entry]),
    );
    const found = new Set<string>();
    model.scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      if (!node.geometry.getAttribute("position")?.count)
        throw new Error("Empty laboratory geometry");
      for (const material of Array.isArray(node.material)
        ? node.material
        : [node.material]) {
        if (!(material instanceof MeshStandardMaterial))
          throw new Error("Invalid laboratory physical material");
        const entry = entries.get(material.name);
        const transmitting =
          material instanceof MeshPhysicalMaterial && material.transmission > 0;
        if (
          node.userData.lighting === "static" &&
          !transmitting &&
          material.emissive.getHex() === 0 &&
          !entry
        )
          throw new Error(`Missing laboratory lightmap: ${material.name}`);
        if (entry) {
          if (!node.geometry.getAttribute("uv1"))
            throw new Error(
              `Missing laboratory lightmap UV1: ${material.name}`,
            );
          found.add(material.name);
        }
      }
    });
    if (found.size !== entries.size)
      throw new Error("Unknown laboratory lightmap material");
    model.scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const materials = Array.isArray(node.material)
        ? node.material
        : [node.material];
      // Three's shadow depth shaders do not model physical transmission.
      node.castShadow = !materials.some(
        (material) =>
          material instanceof MeshPhysicalMaterial && material.transmission > 0,
      );
      node.receiveShadow = true;
      for (const material of Array.isArray(node.material)
        ? node.material
        : [node.material]) {
        if (!(material instanceof MeshStandardMaterial)) continue;
        const entry = entries.get(material.name);
        if (!entry) continue;
        const texture = textures.get(entry.path)!;
        texture.channel = 1;
        texture.colorSpace = LinearSRGBColorSpace;
        texture.flipY = false;
        // Blender's exporter flips UV V to glTF's top-left convention, while
        // EXRLoader already reverses scanlines into bottom-up texture data.
        // Restore Blender V only for its external baked maps, not the panorama.
        texture.repeat.y = -1;
        texture.offset.y = 1;
        material.lightMap = texture;
        bindBakedIndirectPolicy(material);
        // SOURCE.md: Blender bakes albedo-normalized outgoing radiance; Three's
        // RE_IndirectDiffuse_Physical applies Lambert 1/pi to irradiance.
        material.lightMapIntensity = entry.intensity * Math.PI;
        material.needsUpdate = true;
      }
    });
    const environment = textures.get(manifest.environment)!;
    environment.mapping = EquirectangularReflectionMapping;
    environment.colorSpace = LinearSRGBColorSpace;
    return {
      environment,
      dispose,
      clonePart(part, policy = "baked") {
        if (disposed) throw new Error("Laboratory kit disposed");
        return new LaboratoryPartInstance(roots.get(part)!, policy);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
