import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildClientStyles, files } from "./styles.mjs";
const clientRoot = path.dirname(fileURLToPath(import.meta.url)),
  packageRoot = path.dirname(clientRoot);
const toolRoot = process.env.OPENSDL_ESBUILD_ROOT ?? clientRoot;
if (!path.isAbsolute(toolRoot))
  throw new Error("OPENSDL_ESBUILD_ROOT must be absolute");
const require = createRequire(path.join(toolRoot, "package.json"));
const modelRoot = path.join(
  process.env.OPENSDL_SOURCE_ROOT ?? path.resolve(packageRoot, ".."),
  "web/instrument-model",
);
export const modelImports = Object.freeze({
  "@opensdl/instrument-model/contract": path.join(modelRoot, "contract.js"),
  "@opensdl/instrument-model": path.join(modelRoot, "index.js"),
});
const sharedThree = {
  name: "instrument-three",
  setup(build) {
    build.onResolve({ filter: /^three$/ }, () => ({
      path: path.join(toolRoot, "node_modules/three/build/three.module.js"),
    }));
  },
};
export async function bundleClientEntry(entry, inject, platform) {
  if (platform !== "web" && platform !== "native")
    throw new Error("Unknown OpenSDL client platform");
  const esbuild = require("esbuild");
  if (esbuild.version !== "0.27.7")
    throw new Error("OpenSDL client requires esbuild 0.27.7");
  const result = await esbuild.build({
    absWorkingDir: packageRoot,
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "browser",
    target: platform === "native" ? "es2015" : "es2022",
    jsx: "automatic",
    external: inject,
    minify: true,
    loader: { ".png": "dataurl" },
    alias: {
      ...modelImports,
      react: path.join(clientRoot, "shared/reactBoundary.js"),
      "@opensdl/production-react-elements": path.join(
        toolRoot,
        "node_modules/react/cjs/react.production.js",
      ),
      "react/jsx-runtime": path.join(
        toolRoot,
        "node_modules/react/cjs/react-jsx-runtime.production.js",
      ),
    },
    banner: { js: 'const __opensdlHostReact = require("react");' },
    plugins: [sharedThree],
    nodePaths: [path.join(toolRoot, "node_modules")],
    metafile: true,
    logLevel: "silent",
  });
  const imports = [
    "react",
    ...Object.values(result.metafile.outputs).flatMap((output) =>
      output.imports.filter((item) => item.external).map((item) => item.path),
    ),
  ];
  if (imports.some((request) => !inject.includes(request)))
    throw new Error("Undeclared OpenSDL client import");
  if (result.outputFiles.length !== 1)
    throw new Error("Unexpected OpenSDL bundle outputs");
  let code = result.outputFiles[0].text;
  if (platform === "native") {
    const babel = require("@babel/core");
    const transformed = await babel.transformAsync(code, {
      babelrc: false,
      configFile: false,
      plugins: [
        require("@babel/plugin-transform-classes"),
        require("@babel/plugin-transform-block-scoping"),
      ],
      compact: true,
      comments: false,
    });
    if (!transformed?.code) throw new Error("Empty OpenSDL native transform");
    code = (
      await esbuild.transform(transformed.code, {
        format: "cjs",
        minifyIdentifiers: true,
        minifyWhitespace: true,
        minifySyntax: false,
      })
    ).code;
  }
  return { code, imports };
}
const media = (extension) =>
  ({
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".exr": "image/x-exr",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
  })[extension];
export async function buildClientModules({
  outputDirectory = packageRoot,
  write = true,
} = {}) {
  const esbuild = require("esbuild");
  if (esbuild.version !== "0.27.7")
    throw new Error("OpenSDL client requires esbuild 0.27.7");
  const manifest = JSON.parse(
    await readFile(path.join(packageRoot, "plugin.json"), "utf8"),
  );
  const declarations = manifest.extensions["com.liyanlabs"].clientModules;
  const outputs = new Map(),
    artifacts = [];
  const nodePaths = [path.join(toolRoot, "node_modules")];
  for (const platform of ["web", "native"]) {
    const declaration = declarations.find(
      (row) => row.platform === platform && row.id === "opensdl",
    );
    if (!declaration) throw new Error("OpenSDL module declaration missing");
    const result = await bundleClientEntry(
      `client/${platform}/index.tsx`,
      declaration.inject,
      platform,
    );
    const source = `register({id:"opensdl",factory(require){const module={exports:{}};const exports=module.exports;${result.code}\nreturn module.exports;}});\n`;
    outputs.set(declaration.entry, Buffer.from(source));
    artifacts.push({ platform, source });
  }
  const scene = await esbuild.build({
    absWorkingDir: packageRoot,
    entryPoints: ["client/scene/index.tsx"],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    minify: true,
    plugins: [sharedThree],
    nodePaths,
    alias: {
      ...modelImports,
      "@liyanlabs/plugin-ui": path.join(clientRoot, "scene/ui.tsx"),
    },
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  outputs.set("client/dist/scene.js", Buffer.from(scene.outputFiles[0].text));
  outputs.set(
    "client/dist/style.css",
    Buffer.from(await buildClientStyles({ toolRoot })),
  );
  const assetFiles = await files(path.join(clientRoot, "assets"));
  for (const file of assetFiles.filter((file) => media(path.extname(file))))
    outputs.set(
      path.relative(packageRoot, file).replaceAll("\\", "/"),
      await readFile(file),
    );
  const notices = await Promise.all(
    assetFiles
      .filter((file) => !media(path.extname(file)))
      .map(async (file) => ({
        path: path.relative(packageRoot, file).replaceAll("\\", "/"),
        content: await readFile(file, "utf8"),
      })),
  );
  outputs.set(
    "client/assets/notices.json",
    Buffer.from(
      JSON.stringify({ schema: "liyanlabs.opensdl-asset-notices/1", notices }) +
        "\n",
      "utf8",
    ),
  );
  const modules = [];
  for (const declaration of declarations) {
    const paths = [
      declaration.entry,
      "client/dist/style.css",
      ...(declaration.platform === "native" ? ["client/dist/scene.js"] : []),
      ...[...outputs.keys()].filter((key) => key.startsWith("client/assets/")),
    ];
    const descriptors = paths.map((filePath) => {
      const bytes = outputs.get(filePath);
      return {
        path: filePath,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.length,
        mediaType: media(path.extname(filePath)),
      };
    });
    if (
      descriptors.some(
        (file) => !file.mediaType || file.size > 8 * 1024 * 1024,
      ) ||
      descriptors.reduce((sum, file) => sum + file.size, 0) > 32 * 1024 * 1024
    )
      throw new Error(
        "OpenSDL module exceeds resource budget: " +
          JSON.stringify(
            descriptors.filter(
              (file) => !file.mediaType || file.size > 8 * 1024 * 1024,
            ),
          ),
      );
    modules.push({ ...declaration, files: descriptors });
  }
  const metadata = { schema: "liyanlabs.opensdl-client-build/1", modules };
  if (write) {
    for (const [file, bytes] of outputs) {
      const target = path.join(outputDirectory, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    await writeFile(
      path.join(outputDirectory, "client-build.json"),
      JSON.stringify(metadata) + "\n",
      "utf8",
    );
  }
  return {
    metadata,
    artifacts,
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  let outputDirectory;
  if (process.argv.length === 4 && process.argv[2] === "--output-dir")
    outputDirectory = path.resolve(process.argv[3]);
  else if (process.argv.length !== 2)
    throw new Error(
      "Usage: node client/build.mjs [--output-dir <package-root>]",
    );
  process.stdout.write(
    JSON.stringify((await buildClientModules({ outputDirectory })).metadata) +
      "\n",
  );
}
