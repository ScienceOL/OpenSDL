import { buildClientStyles } from "./client/styles.mjs";
import { modelImports } from "./client/build.mjs";

export default {
  entry: "client/preview/index.tsx",
  alias: modelImports,
  styles: ({ toolRoot }) =>
    buildClientStyles({ toolRoot, scope: ".opensdl-preview" }),
};
