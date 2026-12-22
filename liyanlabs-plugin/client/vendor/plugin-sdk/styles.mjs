import path from "node:path";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";

export async function files(root) {
  return (
    await Promise.all(
      (await readdir(root, { withFileTypes: true }))
        .filter(
          (entry) => entry.name !== "node_modules" && entry.name !== "dist",
        )
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((entry) =>
          entry.isDirectory()
            ? files(path.join(root, entry.name))
            : [path.join(root, entry.name)],
        ),
    )
  ).flat();
}

export async function buildPluginStyles({
  sourceRoot,
  toolRoot = sourceRoot,
  prefix,
  scope = `.liyanlabs-plugin-${prefix}`,
}) {
  if (!path.isAbsolute(sourceRoot) || !path.isAbsolute(toolRoot)) {
    throw Error("Plugin CSS roots must be absolute");
  }
  if (typeof prefix !== "string" || !/^[a-z]+$/.test(prefix)) {
    throw Error("Plugin CSS prefix must contain lowercase letters");
  }
  if (!/^\.[a-z][a-z0-9-]*$/.test(scope)) {
    throw Error("Invalid plugin CSS scope");
  }
  const require = createRequire(path.join(toolRoot, "package.json"));
  const tokens = [
    "background",
    "foreground",
    "card",
    "card-foreground",
    "popover",
    "popover-foreground",
    "primary",
    "primary-foreground",
    "secondary",
    "secondary-foreground",
    "muted",
    "muted-foreground",
    "accent",
    "accent-foreground",
    "destructive",
    "border",
    "input",
    "ring",
  ];
  const radiusTokens = [
    "--radius-sm: calc(var(--radius, 0.625rem) - 4px);",
    "--radius-md: calc(var(--radius, 0.625rem) - 2px);",
    "--radius-lg: var(--radius, 0.625rem);",
    "--radius-xl: calc(var(--radius, 0.625rem) + 4px);",
  ];
  const compiler = await require("@tailwindcss/node").compile(
    `
@import "tailwindcss/theme.css" layer(theme) prefix(${prefix});
@import "tailwindcss/utilities.css" layer(utilities) prefix(${prefix});
@custom-variant dark (&:where(.dark, .dark *));
@theme inline { ${["2xs", "xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl"].map((name) => `--text-${name}: var(--ui-text-${name}); --text-${name}--line-height: var(--ui-leading-${name});`).join(" ")} ${radiusTokens.join(" ")} ${tokens.map((name) => `--color-${name}: var(--${name});`).join(" ")} }
`,
    { base: toolRoot, onDependency: () => {} },
  );
  const candidates = new Set();
  for (const file of await files(sourceRoot)) {
    if (
      !/\.(tsx?|json)$/.test(file) ||
      file.includes(".test.") ||
      file.includes(`${path.sep}__`)
    ) {
      continue;
    }
    for (const token of (await readFile(file, "utf8")).matchAll(
      /[A-Za-z0-9_@.[\]#%():,/'!-]+/g,
    )) {
      candidates.add(token[0]);
    }
  }
  const css = require("postcss").parse(compiler.build([...candidates]));
  css.walkRules((rule) => {
    let parent = rule.parent;
    while (parent) {
      if (
        parent.type === "rule" ||
        (parent.type === "atrule" && parent.name.endsWith("keyframes"))
      ) {
        return;
      }
      parent = parent.parent;
    }
    rule.selectors = rule.selectors.flatMap((selector) =>
      selector === ":root" || selector === ":host"
        ? `:where(${scope})`
        : [
            `:where(${scope}) ${selector}`,
            ...(selector.startsWith(".")
              ? [`:where(${scope})${selector}`]
              : []),
          ],
    );
  });
  return css.toString();
}
