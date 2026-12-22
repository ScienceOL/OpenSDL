# OpenSDL LiyanLabs Plugin (`com.liyanlabs.opensdl`)

`com.liyanlabs.opensdl` is an OpenSDL-owned, device-local LiyanLabs plugin that
ships the persistent OpenSDL stdio provider (`bin/liyanlabs-plugin-opensdl`),
the OpenSDL laboratory CLI (`bin/lab`), the 46-tool catalog (`tools.json`),
agent usage skill (`skills/opensdl-scene/SKILL.md`), icon (`assets/icon.png`),
and standalone Web/Desktop and React Native client modules (`client/`) built
against `@liyanlabs/plugin-sdk`.

The plugin declares the standard LiyanLabs extension schema
(`https://liyanlabs.com/schemas/plugin-extension/2.0.0`) with a single
connectionless persistent `localProviders` entry (`protocol: "plugin-provider/1"`,
`transport: "stdio"`, `connectionModes: ["none"]`, `lifecycle.mode: "persistent"`,
`mediaPublish`, `identityAssertion`, `localPrompt`) and `clientModules` with
`hasSettingsPage: true`. Installing the plugin on a Desktop/Runner exposes
**Laboratory Workbench** (unifying physical and virtual simulation laboratories
with **Overview**, **Devices**, **Simulation**, **Workflows**, and **Settings**
views) and **Experiment Workflow** directly in Web/Desktop and native mobile
clients without modifying host frontend code.

## Package Layout

- `plugin.json` — Canonical plugin manifest (`com.liyanlabs.opensdl`) declaring
  `localProviders`, `skills`, `cli`, `teamSharing`, and Web/Native `clientModules`.
  On Windows targets, `scripts/package.py` rewrites `bin/liyanlabs-plugin-opensdl`
  and `bin/lab` entrypoints to `.exe`.
- `tools.json` — `liyanlabs.plugin-tools/1` catalog of 46 tools shared directly
  with `crates/opensdl-provider` via compile-time embedding.
- `bin/liyanlabs-plugin-opensdl` (`.exe` on Windows) — Persistent `stdio` MCP
  provider built from `crates/opensdl-provider`.
- `bin/lab` (`.exe` on Windows) — Laboratory CLI built from `crates/lab-cli` for
  Blender scene conversion, room validation, room import, and simulation control.
- `assets/icon.png` and `assets/SOURCE.md` — Transparent-background plugin icon
  and provenance record.
- `skills/opensdl-scene/SKILL.md` — Model usage instructions for laboratory
  scenes, Hub instruments, and simulation workflows.
- `client/` — Standalone Web/Desktop and React Native UI modules built against
  `@liyanlabs/plugin-sdk` using generic `ctx.tools`, `ctx.media`,
  `ctx.preferences`, and `ctx.users` primitives.
- `scripts/package.py` and `scripts/test_package.py` — Deterministic USTAR
  `liyanlabs.plugin-package/2` packager, verifier, Ed25519 catalog admission
  assembler, and publisher.

## Local-First Authority and Experiment Workflows

- Provider execution, instrument credentials, local state, and OCI Hub downloads
  remain on the explicitly selected online Desktop/Runner. Client UI modules
  receive no operational credentials or local executable paths.
- Experiment drafts and runs belong to the authenticated caller's installation
  and selected Runner. The model can inspect state and save reversible drafts,
  while starting, confirming, or stopping runs and mutating physical instruments
  requires host-owned approval (`teamSharing.highRiskConfirmation: "actor"`).
- Team sharing supports scoped inventory reads and role-gated actions
  (`defaultRole: "viewer"`). Disabled, revoked, stale, or offline installations
  fail closed without queuing offline operations or falling back to another
  device or cloud execution.

## Install, Connect, and Administer Membership

1. Sign into LiyanLabs Desktop, select the target online device in **Plugins**,
   and install `com.liyanlabs.opensdl` from the catalog (or import a locally
   packaged `package.tar.gz`).
2. Review permissions and enable the installation. Open **Laboratory Workbench**
   from the workspace sidebar, native drawer, or Capsule add menu.
3. Choose **Only this computer**, **Remote laboratory: account sign-in**, or
   **Remote laboratory: paired computer**, or click **New simulation lab** to
   launch a hardware-free simulation workspace alongside physical instruments.
4. On a laboratory host using account mode, bind and manage member roles with
   the `lab` CLI:

```sh
lab --instance laboratory auth account grant MEMBER_ACCOUNT_ID --role viewer
lab --instance laboratory auth account list
lab --instance laboratory auth account revoke MEMBER_ACCOUNT_ID
```

Roles (`viewer`, `operator`, `admin`) and revocations take effect live.

## Build and Package Locally

Build both Rust binaries from the OpenSDL workspace root:

```sh
cargo build --release --locked --package opensdl-provider --bin liyanlabs-plugin-opensdl
cargo build --release --locked --package lab-cli --bin lab
```

Install, test, and bundle the standalone client modules:

```sh
npm ci --prefix liyanlabs-plugin/client --ignore-scripts
npm test --prefix liyanlabs-plugin/client
OPENSDL_ESBUILD_ROOT="$(pwd)/liyanlabs-plugin/client" \
  OPENSDL_SOURCE_ROOT="$(pwd)" \
  node liyanlabs-plugin/client/build.mjs --output-dir .local/opensdl-client
```

Package and verify a deterministic `liyanlabs.plugin-package/2` archive for the
current target (for example `linux` / `x64`, or `windows` / `x64` with `.exe`
binaries):

```sh
REVISION="$(git rev-parse HEAD)"
python liyanlabs-plugin/scripts/package.py package \
  --provider-binary target/release/liyanlabs-plugin-opensdl \
  --cli-binary target/release/lab \
  --platform linux \
  --arch x64 \
  --revision "$REVISION" \
  --client-root .local/opensdl-client \
  --output .local/opensdl-package

python liyanlabs-plugin/scripts/package.py verify \
  --plan .local/opensdl-package/linux-x64.plan.json
```

Run the packaging unit tests with:

```sh
python -m unittest discover -s liyanlabs-plugin/scripts -p "test_*.py" -v
```

## Signed Four-Target Release Workflow

`.github/workflows/plugin-release.yml` runs on `plugin-v*` / `v*` tag pushes
and manual `workflow_dispatch` (`test`, `uat`, or `prod`):

1. **`client`** runs packaging script tests, installs and tests `client/`, and
   builds `client/dist/`, `client/assets/`, and `client-build.json`.
2. **`package`** builds `liyanlabs-plugin-opensdl` and `lab` across all four
   Desktop targets (`darwin-arm64`, `darwin-x64`, `linux-x64`, `windows-x64`),
   packs content-addressed `sha256/<digest>/package.tar.gz` and
   `sha256/<digest>/manifest.json` objects, and runs `package.py verify`.
3. **`sign-and-publish`** verifies all four target plans, uploads immutable
   objects to `storage.liyanlabs.com/liyanlabs-downloads/releases/plugins/opensdl`,
   signs a `liyanlabs.plugin-catalog-admission/1` document with Ed25519
   (`package.py assemble`), and submits it to
   `POST /liyanlabs/api/v1/plugins/catalog/admissions` (`package.py publish`).

## Resource Budgets and Lifecycle Checks

- Client module budgets: at most 128 files per module, 8 MiB per file, and
  32 MiB total. Metadata resources (`assets/icon.png`, `plugin.json`,
  `tools.json`) are embedded in `liyanlabs.plugin-metadata/1` and verified by
  SHA-256 against the archive envelope.
- Closing, disabling, revoking, updating, or changing device generation stops
  active subscriptions and invalidates stale authority immediately.
- See [assets/SOURCE.md](assets/SOURCE.md) for icon provenance and update
  requirements.
