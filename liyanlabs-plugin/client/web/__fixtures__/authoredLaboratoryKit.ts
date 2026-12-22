import { URL as FileURL } from "node:url";
import { readFileSync } from "node:fs";
import { Texture } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { LaboratoryKit } from "../simulation/laboratoryKitResources";
import { LaboratoryPartInstance } from "../simulation/laboratoryMaterialPolicy";
import { disposeAsset } from "../simulation/simulationAssetResources";
/** Committed geometry, transforms and materials; embedded image decoding is IO. */
export async function authoredLaboratoryKit(): Promise<LaboratoryKit> {
  const bytes = readFileSync(
    new FileURL("../../assets/laboratory/photoreal/kit.glb", import.meta.url),
  );
  const data = new ArrayBuffer(bytes.length);
  new Uint8Array(data).set(bytes);
  const loader = new GLTFLoader();
  loader.register((parser) => {
    parser.loadTexture = async () => new Texture();
    return { name: "test_image_io" };
  });
  const { scene } = await loader.parseAsync(data, "");
  const environment = new Texture();
  return {
    environment,
    dispose() {
      disposeAsset(scene);
      environment.dispose();
    },
    clonePart(part, policy = "baked") {
      const source = scene.getObjectByName(part);
      if (!source) throw new Error(`Missing actual asset part ${part}`);
      return new LaboratoryPartInstance(source, policy);
    },
  };
}
