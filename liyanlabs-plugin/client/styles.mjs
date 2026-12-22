import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPluginStyles } from "@liyanlabs/plugin-sdk/styles";
export { files } from "@liyanlabs/plugin-sdk/styles";

const sourceRoot = path.dirname(fileURLToPath(import.meta.url));

export async function buildClientStyles({
  toolRoot = process.env.OPENSDL_ESBUILD_ROOT ?? sourceRoot,
  scope = ".opensdl-plugin",
} = {}) {
  return buildPluginStyles({
    sourceRoot,
    toolRoot,
    prefix: "osdl",
    scope,
  });
}
