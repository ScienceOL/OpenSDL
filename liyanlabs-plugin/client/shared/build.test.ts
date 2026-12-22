// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
let outputDirectory: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (outputDirectory) {
    const target = path.resolve(outputDirectory);
    if (!target.startsWith(path.resolve(tmpdir()) + path.sep))
      throw new Error("Unexpected build test output directory");
    await rm(target, { recursive: true, force: true });
    outputDirectory = undefined;
  }
});
it("preserves module resolution errors while auditing external imports", async () => {
  vi.stubEnv(
    "OPENSDL_ESBUILD_ROOT",
    fileURLToPath(new URL("../", import.meta.url)),
  );
  const { bundleClientEntry } = await import("../build.mjs");

  await expect(
    bundleClientEntry(
      "client/shared/__fixtures__/metafile-error.fixture.ts",
      [],
      "web",
    ),
  ).rejects.toMatchObject({
    errors: [
      expect.objectContaining({
        text: expect.stringContaining("Could not resolve"),
      }),
    ],
  });
});

it("builds deterministic independent platform graphs with packaged scene and verified assets", async () => {
  vi.stubEnv(
    "OPENSDL_ESBUILD_ROOT",
    fileURLToPath(new URL("../", import.meta.url)),
  );
  const { buildClientModules } = await import("../build.mjs");
  outputDirectory = await mkdtemp(path.join(tmpdir(), "opensdl-client-test-"));
  const first = await buildClientModules({ outputDirectory }),
    second = await buildClientModules({ write: false });
  expect(first.metadata).toEqual(second.metadata);
  const require = createRequire(
    fileURLToPath(new URL("../package.json", import.meta.url)),
  );
  const babel = require("@babel/core");
  for (const artifact of first.artifacts.filter(
    (item) => item.platform === "native",
  )) {
    expect(() =>
      babel.transformSync(artifact.source, {
        babelrc: false,
        configFile: false,
        plugins: [
          [
            require("@babel/plugin-transform-block-scoping"),
            { throwIfClosureRequired: true },
          ],
        ],
      }),
    ).not.toThrow();
  }
  const hermesBinaries: Partial<Record<NodeJS.Platform, string>> = {
    win32: "win64-bin/hermesc.exe",
    darwin: "osx-bin/hermesc",
    linux: "linux64-bin/hermesc",
  };
  const hermesBinary = hermesBinaries[process.platform];
  const hermesPath = hermesBinary
    ? fileURLToPath(
        new URL(
          `../node_modules/hermes-compiler/hermesc/${hermesBinary}`,
          import.meta.url,
        ),
      )
    : undefined;
  if (hermesPath && existsSync(hermesPath)) {
    execFileSync(hermesPath, [
      "-w",
      "-ferror-limit=1",
      "-max-diagnostic-width=100",
      "-emit-binary",
      "-out",
      path.join(outputDirectory, "native.hbc"),
      path.join(outputDirectory, "client/dist/native.js"),
    ]);
  }
  const index = await readFile(
    path.join(outputDirectory, "client-build.json"),
    "utf8",
  );
  expect(JSON.parse(index)).toEqual(first.metadata);
  const css = await readFile(
    path.join(outputDirectory, "client/dist/style.css"),
    "utf8",
  );
  expect(css).toContain("container-name: laboratory");
  expect(css).toMatch(/@container laboratory \(width >= 760px\)/);
  const postcss = require("postcss") as typeof import("postcss");
  const parsedCss = postcss.parse(css);
  expect(parsedCss.nodes.filter((node) => node.type === "rule")).toHaveLength(
    0,
  );
  const utilitiesLayer = parsedCss.nodes.find(
    (node): node is import("postcss").AtRule =>
      node.type === "atrule" &&
      node.name === "layer" &&
      node.params === "utilities" &&
      Boolean(node.nodes),
  );
  expect(utilitiesLayer).toBeDefined();
  let scopedUtilityRuleCount = 0;
  utilitiesLayer?.walkRules((rule) => {
    let parent: typeof rule.parent | import("postcss").Document = rule.parent;
    while (parent && parent !== utilitiesLayer) {
      if (
        parent.type === "rule" ||
        (parent.type === "atrule" && parent.name.endsWith("keyframes"))
      ) {
        return;
      }
      parent = parent.parent;
    }
    scopedUtilityRuleCount += 1;
    expect(
      rule.selectors.every((selector) =>
        selector.includes(":where(.opensdl-plugin)"),
      ),
    ).toBe(true);
  });
  expect(scopedUtilityRuleCount).toBeGreaterThan(0);
  const notices = JSON.parse(
    await readFile(
      path.join(outputDirectory, "client/assets/notices.json"),
      "utf8",
    ),
  );
  const noticePaths = notices.notices.map(
    (notice: { path: string }) => notice.path,
  );
  expect([...noticePaths].sort()).toEqual(
    [
      "client/assets/laboratory/ec66/SOURCE.md",
      "client/assets/laboratory/photoreal/SOURCE.md",
      "client/assets/laboratory/starter/LICENSE",
      "client/assets/laboratory/ur5e/LICENSE",
      "client/assets/laboratory/ur5e/SOURCE.md",
      "client/assets/manufacturer-marks.md",
      "client/assets/models/LICENSE",
      "client/assets/models/SOURCE.md",
    ].sort(),
  );
  for (const noticePath of noticePaths) {
    const notice = notices.notices.find(
      (candidate: { path: string }) => candidate.path === noticePath,
    );
    expect(noticePath.startsWith("client/assets/")).toBe(true);
    expect(notice.content).toBe(
      await readFile(
        fileURLToPath(
          new URL(noticePath.replace("client/", "../"), import.meta.url),
        ),
        "utf8",
      ),
    );
  }
  expect(first.metadata.schema).toBe("liyanlabs.opensdl-client-build/1");
  expect(first.artifacts.map((item) => item.platform)).toEqual([
    "web",
    "native",
  ]);
  for (const module of first.metadata.modules) {
    expect(module.id).toBe("opensdl");
    expect(
      module.files.some((file) => file.path === "client/assets/notices.json"),
    ).toBe(true);
    expect(
      module.files.some((file) => file.path === "client/dist/style.css"),
    ).toBe(true);
    expect(
      module.files.some(
        (file) => file.path === "client/assets/laboratory/starter/room.glb",
      ),
    ).toBe(true);
    expect(
      module.files.some(
        (file) => file.path === "client/assets/laboratory/ec66/ec66.glb",
      ),
    ).toBe(true);
    expect(
      module.files.reduce((size, file) => size + file.size, 0),
    ).toBeLessThan(32 * 1024 * 1024);
    for (const file of module.files) {
      expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(file.size).toBeGreaterThan(0);
      expect(file.size).toBeLessThanOrEqual(8 * 1024 * 1024);
    }
  }
  expect(
    first.metadata.modules
      .find((module) => module.platform === "native")
      ?.files.some((file) => file.path === "client/dist/scene.js"),
  ).toBe(true);
  const expectedModelPreviews = [
    "client/assets/models/control-plane-server.png",
    "client/assets/models/elite-es66-robot.png",
    "client/assets/models/heated-stirrer.png",
    "client/assets/models/onvif-ptz-camera.png",
    "client/assets/models/orbbec-gemini-335.png",
    "client/assets/models/pipette.png",
    "client/assets/models/prcxi-sc9300-workstation.png",
    "client/assets/models/syringe-pump.png",
    "client/assets/models/thermal-cycler.png",
    "client/assets/models/worker-host-linux.png",
    "client/assets/models/worker-host-macos.png",
    "client/assets/models/worker-host-ubuntu.png",
    "client/assets/models/worker-host-windows.png",
    "client/assets/models/xyz-linear-stage.png",
  ];
  for (const platform of ["web", "native"] as const) {
    const module = first.metadata.modules.find(
      (candidate) => candidate.platform === platform,
    );
    const modelFiles = (module?.files ?? []).filter((file) =>
      file.path.startsWith("client/assets/models/"),
    );
    expect(modelFiles.map((file) => file.path).sort()).toEqual(
      expectedModelPreviews,
    );
    expect(modelFiles.every((file) => file.mediaType === "image/png")).toBe(
      true,
    );
    expect(
      module?.files.some(
        (file) =>
          file.path === "client/assets/models/LICENSE" ||
          file.path === "client/assets/models/SOURCE.md",
      ),
    ).toBe(false);
  }
  for (const artifact of first.artifacts) {
    let registered = false;
    new Function("register", artifact.source)(
      (value: { id: string; factory: unknown }) => {
        expect(value.id).toBe("opensdl");
        expect(typeof value.factory).toBe("function");
        registered = true;
      },
    );
    expect(registered).toBe(true);
    expect(artifact.source).not.toContain("/simulation-scene");
    expect(artifact.source).not.toContain("desktopLabServer");
    if (artifact.platform === "native") {
      expect(artifact.source).not.toContain("THREE.");
    }
  }
}, 20000);
