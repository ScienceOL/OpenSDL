# OpenSDL

**Open Self-Drive Lab** is a distributed laboratory management and device
control system. It connects instruments across worker nodes and exposes their
inventory, status, and commands through a common API and CLI.

## Features

1. **Control-plane high availability.** Ready control-plane replicas share an
   etcd-backed worker directory. With multiple replicas and a healthy etcd
   quorum, new requests can reach a surviving replica and continue to operate
   devices on healthy workers. An instrument stays with its owning worker. If
   that worker goes offline, access resumes when the worker recovers or an
   operator explicitly transfers ownership. Verify device state before
   retrying a command interrupted in transit.
   [Cluster deployment](docs/cluster.md)
2. **Role-based access control (RBAC).** Built-in read and operate scopes are
   available through LiyanLabs account and paired-device authentication.
   Cluster membership administration requires separate directory credentials.
   Access grants are scoped to the laboratory.
   [Paired-device permissions](docs/paired-authentication.md) ·
   [Cluster trust roles](docs/architecture/cluster.md)

> 📚 **Documentation Hub**: For a complete, role-based guide to connecting a physical laboratory, configuring instruments and cameras, deploying a multi-node cluster, managing members in LiyanLabs **实验室中台**, and reviewing the roadmap, see **[`docs/README.md`](docs/README.md)**.

## Install the CLI

Install the pre-built **`lab`** command. Rust, Docker, and a source checkout are
not required. The installer detects your operating system and CPU.

**Linux / macOS:**

```bash
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/ScienceOL/OpenSDL/releases/latest/download/lab-cli-installer.sh | sh
```

**Windows (PowerShell):**

```powershell
powershell -ExecutionPolicy Bypass -c "irm https://github.com/ScienceOL/OpenSDL/releases/latest/download/lab-cli-installer.ps1 | iex"
```

Open a new terminal after installation, then check:

```bash
lab --version
lab --help
```

The default install directory is `~/.cargo/bin` (`%USERPROFILE%\.cargo\bin` on
Windows), or `$CARGO_HOME/bin` when configured. If `lab` is not found, follow
the installer's PATH instructions or add that directory to your PATH.

Update to the latest release by running the installer again, or use the
installed updater:

```bash
lab-cli-update
```

| Platform | Pre-built targets |
|---|---|
| macOS | Apple Silicon (ARM64), Intel (x86-64) |
| Linux | x86-64 GNU / musl, ARM64 GNU |
| Windows | x86-64 MSVC |

Archives and SHA-256 checksums are also available on the
[latest release page](https://github.com/ScienceOL/OpenSDL/releases/latest).
The installer filenames and updater use the package name `lab-cli`; the
command you run is `lab`.

## Quick start

Start a local server in one terminal:

```bash
lab serve
```

In a second terminal:

```bash
lab status
lab device list
lab stop
```

With no hardware configured, an empty device list is expected. By default,
`lab serve` starts an MQTT broker on port 1883 and uses a local Unix socket
on Linux/macOS or loopback TCP on Windows. `lab` discovers the local server
automatically. On Linux/macOS, use `lab serve --detach` to run it in the
background.

Set the laboratory display name with `lab serve --name "Microscopy Lab"` or
`OSDL_LAB_NAME`. The server uses its host name by default. Edits made through
the laboratory profile API persist per instance in the server data directory
and take precedence over the startup default.

To connect laboratory hardware, download the matching source archive from the
release page (or clone this repository) for its `registry/unilabos` device
schemas and [recipe configurations](docs/recipes/README.md). The CLI installer
installs executables; it does not install device schemas or flash ESP32 boards.
From the repository root, start with:

```bash
lab serve --registry registry/unilabos
```

Without those schemas, the default server logs a registry-loading warning;
its API remains available, but it cannot match UniLabOS devices. Follow the
recipe for your hardware to configure transports and firmware. For all options,
run `lab serve --help`.

Portable asset commands run independently of the hardware server:

```bash
lab daemon start
lab validate path/to/asset
lab build path/to/asset --tag localhost/lab/demo:1.0.0
lab images
lab inspect localhost/lab/demo:1.0.0
lab push localhost/lab/demo:1.0.0 registry.example/lab/demo:1.0.0
lab pull registry.example/lab/demo:1.0.0 --output ./downloaded-asset
lab daemon stop
```

`lab validate` checks a portable package at any filesystem path. For
model-backed instruments it also executes every declared action through the
production kinematic controller, advances the deterministic state, validates
every resulting GLB-bound observation, and supports `--json` evidence. See
[asset validation](docs/lab-cli.md#validate-a-portable-asset) for the scope and
its external-physics limitations.

`lab build` validates and packages one private snapshot of the working tree,
creating a deterministic OCI artifact and admitting it to the local
content-addressed store. Validating and encoding the same snapshot prevents a
later working-tree edit from bypassing conformance. The daemon keeps the store
available across commands and processes; `lab pack` exposes the same snapshot
validation when an explicit OCI image-layout directory is needed. `lab split` can extract selected
OpenUSD prims into child asset directories, which then follow the same build,
push, pull, and run lifecycle. See [`docs/lab-cli.md`](docs/lab-cli.md) for
the complete Hub workflow.

## Run an OpenSDL cluster

`labadm` starts a control plane and work-plane nodes on a LAN or a routed
private network. One control endpoint inventories and operates devices on all
admitted workers. Multiple control-plane replicas and an etcd quorum provide
failover. See the [cluster deployment guide](docs/cluster.md).

## What is OpenSDL?

OpenSDL connects laboratory hardware to your application through a unified
control layer. Protocol adapters let it consume device descriptions and encode
commands for multiple driver ecosystems without running their platform software.
The included UniLabOS adapter supports the
[Uni-Lab-OS](https://github.com/deepmodeling/Uni-Lab-OS) device-description
ecosystem.

```
              Your Application (Liyan Labs, LIMS, custom)
                        │
                        │  gRPC / CLI
                        │
┌───────────────────────▼────────────────────────────────────┐
│                     Mother Node                             │
│                     (RPi / PC / Server)                     │
│                                                             │
│  ┌──────────┐  ┌────────────┐  ┌───────────┐  ┌─────────┐ │
│  │  Engine  │──│  Protocol  │──│ Transport │──│  MQTT   │ │
│  │          │  │  Adapters  │  │   Layer   │  │ Broker  │ │
│  └──────────┘  └────────────┘  └───────────┘  └────┬────┘ │
│                                                     │      │
│  registry/              SQLite Event Store          │      │
│  └── unilabos/  (YAML schemas + Rust codecs)        │      │
└─────────────────────────────────────────────────────┼──────┘
                                                      │
         Multiple transport paths ────────────────────┤
                                                      │
     ┌────────────────┬──────────────┬────────────────┘
     │                │              │
  WiFi/MQTT       USB Serial       TCP
     │                │              │
┌────▼────┐     ┌────▼────┐   ┌────▼────┐
│  ESP32  │     │ Direct  │   │ Network │
│  Child  │     │ Device  │   │ Device  │
│  Node   │     │         │   │         │
└────┬────┘     └────┬────┘   └─────────┘
     │ 485/232       │ USB
  Syringe          Balance
   Pump
```

## How It Works

**Mother node** — A Raspberry Pi, PC, or server running the OSDL engine with an embedded MQTT broker, SQLite event store, and mDNS service discovery. It holds the device registry, runs driver logic, and exposes a unified API.

**Child node** — A low-cost ESP32 module (~$5) with a serial interface (RS-485/232/USB). It is a **transparent serial-to-MQTT bridge** — it does not run drivers or understand device protocols. All intelligence lives on the mother.

**Transport layer** — Separates *how bytes reach devices* from *what bytes mean*:

| Transport | Latency | Use Case |
|-----------|---------|----------|
| **MqttSerial** | 5-20ms | RS-485/232 devices via ESP32 WiFi bridge |
| **DirectSerial** | < 1ms | USB devices plugged directly into mother |
| **TCP** | 1-5ms | Modbus TCP, SCPI, network instruments |

**Lifecycle:**
1. Child node boots → mDNS discovers mother → connects to MQTT broker → reports hardware ID
2. Mother matches hardware ID to a driver in the registry
3. Mother creates a Transport + Device, encodes/decodes via ProtocolAdapter
4. Commands flow: Application → Engine → Transport → Device
5. Responses flow: Device → Transport → Engine → Application

## Key Concepts

- **Transport** — How bytes reach a device (MQTT serial, direct USB, TCP socket). Each device has one transport. The engine doesn't care which kind.
- **ProtocolAdapter** — What bytes mean. Adapts a device driver ecosystem's description standard. Encodes commands to bytes, decodes responses to status. First supported: UniLabOS.
- **Lightweight node (~$5)** — ESP32 as a serial-to-MQTT bridge. No OS, no drivers, no Docker. Firmware bridges bytes and supports node discovery.
- **Event Store** — Append-only SQLite log of all events, commands, and raw serial bytes for forensic replay and debugging.
- **Embeddable** — Use `osdl-core` as a Rust library in your application, or run `lab-cli` as a standalone process.

## Project Structure

```
crates/
├── osdl-core/                   # Core library
│   └── src/
│       ├── engine.rs            # OsdlEngine — main loop, dispatching
│       ├── transport/           # Transport trait + implementations
│       │   ├── mod.rs           # Transport trait, TransportRx
│       │   ├── mqtt_serial.rs   # MQTT serial (ESP32 bridge)
│       │   ├── direct_serial.rs # Direct USB/RS-232/RS-485 (serial feature)
│       │   └── tcp.rs           # TCP socket
│       ├── adapter/             # ProtocolAdapter trait + implementations
│       │   ├── mod.rs           # ProtocolAdapter trait
│       │   ├── unilabos.rs      # UniLabOS ecosystem adapter
│       │   └── onvif.rs         # ONVIF camera adapter
│       ├── driver/builtins/      # Runze, Emm, Laiyu, Sopa, XKC codecs
│       ├── media/               # Camera streaming gateway
│       ├── broker.rs            # Embedded MQTT broker (rumqttd)
│       ├── mdns.rs              # mDNS service discovery
│       ├── store.rs             # SQLite event store
│       ├── protocol.rs          # Unified device model
│       ├── event.rs             # OsdlEvent enum
│       └── config.rs            # OsdlConfig
├── lab-cli/                    # lab CLI: server, client, portable assets
├── osdl-server/                # gRPC service over local sockets / TCP
├── osdl-proto/                 # Shared protobuf / gRPC contract
├── opensdl-assets/             # Asset validation, OCI packaging and registry I/O
└── osdl-firmware-protocol/      # Shared ESP-NOW wire protocol
registry/
└── unilabos/                    # Device YAML schemas
firmware/
├── esp32/                       # ESP32 Rust firmware
├── esp32s3/                     # ESP32-S3 Rust firmware
└── esp32-cpp/                   # MQTT bridge (C++ / PlatformIO)
```

## View devices connected to your LiyanLabs account

Create an OpenSDL API token in LiyanLabs **Settings → Clients**. The token is
shown once. Save it with the CLI, then query your online runners and devices:

```bash
lab api login --server https://liyanlabs.ai
lab api devices
lab api devices --json
lab api logout
```

`lab api login` prompts for the token without showing it on the terminal.
For scripts, pipe it to `lab api login --server URL --token-stdin`. The token
grants only the read-only OpenSDL account API; revoke it in Settings when it
is no longer needed. Devices appear after the selected Desktop or Runner is
online, its Lab Server is running, and the corresponding hardware transport
and device registry are configured. A USB plug-in alone does not configure
a serial port or identify a device driver.

## Build from source

Install Rust 1.89 or newer with [rustup](https://rustup.rs/) and your platform's
C/C++ build tools (Xcode Command Line Tools on macOS, a C compiler on Linux,
or Visual Studio Build Tools with the C++ workload on Windows). Protobuf's
compiler is supplied by the build; you do not need to install it separately.

```bash
git clone https://github.com/ScienceOL/OpenSDL.git
cd OpenSDL
cargo build --locked --release -p lab-cli
cargo run --locked --bin lab -- serve --registry registry/unilabos
cargo test --workspace --locked
```

To install the CLI from this checkout:

```bash
cargo install --locked --path crates/lab-cli
```

Direct USB/RS-232/RS-485 transport is implemented behind the
`osdl-core/serial` feature. Enable it when building for direct serial hardware:

```bash
cargo install --locked --path crates/lab-cli --features osdl-core/serial
```

## Status

OpenSDL is in early development. The current CLI is `lab` (v0.3.0).
Implemented components include the gRPC server, embedded MQTT broker, mDNS
discovery, SQLite event store, MQTT serial, ESP-NOW, TCP, optional direct
serial, ONVIF camera control, and portable assets distributed through OCI
registries. Camera streaming additionally requires MediaMTX and, for the
recipes that use it, FFmpeg; these are not installed by the CLI installer.

Hardware command dispatch does not yet correlate replies into completed
command results. A `PENDING` response means dispatched, not physically
completed. See [known issues](docs/known-issues.md) and the
[hardware recipes](docs/recipes/README.md) for current operational limits.

## Development and releases

Pull requests run the workspace tests on Linux, macOS, and Windows and validate
the cargo-dist release plan. Version tags run the tests, build all six release
targets, and generate the shell and PowerShell installers before publication. See
[the release procedure](docs/releases.md) for versioning and installation checks.

## License

General software and reusable tooling: MIT. Original instrument models, model-specific authoring source, parameters and derived assets: CC BY-NC 4.0, attribution OpenSDL / LiyanLabs. See each instrument's SOURCE.md, packaged LICENSE and tools/instrument-models/LICENSING.md. AX240 1.0.1 was previously published under MIT; that existing grant remains available.

## Local resource management

Resource management is part of the v0.3.1 release line. Install the release
binary from the top of this README, then use one explicit store for an isolated
lab:

```bash
lab asset import ./layout --tag localhost/lab/demo:1.0.0 --cache-dir ./lab-store
lab asset list --json --cache-dir ./lab-store
lab asset tag localhost/lab/demo:1.0.0 localhost/lab/demo:review --cache-dir ./lab-store
lab asset inspect localhost/lab/demo:review --json --cache-dir ./lab-store
lab asset remove localhost/lab/demo:review --cache-dir ./lab-store
lab asset prune --dry-run --json --cache-dir ./lab-store
```

Start the local daemon before a multi-command workflow. It is the same
installed `lab` executable running as a background process, so no second
package or Docker daemon is required. USD splitting additionally needs the
[OpenUSD Python runtime](docs/lab-cli.md#split-an-openusd-scene-into-child-assets);
build/push/pull and kinematic instances are self-contained:

```bash
lab daemon start --cache-dir ./lab-store
lab build ./asset --tag localhost/lab/demo:1.0.0 --cache-dir ./lab-store
lab images --json --cache-dir ./lab-store
lab daemon stop --cache-dir ./lab-store
```

The Docker-style shortcuts operate on the same catalog and instance state:

```bash
lab images --json --cache-dir ./lab-store
lab run localhost/lab/kinematic:1.0.0 --name demo --json --cache-dir ./lab-store
lab ps --json --cache-dir ./lab-store
lab logs demo --tail 20 --cache-dir ./lab-store
lab stop demo --json --cache-dir ./lab-store
lab start demo --json --cache-dir ./lab-store
lab rm demo --cache-dir ./lab-store
```

`lab stop` without a name still shuts down a standalone `lab serve` process.
The managed runtime currently supports packages that declare the local
`kinematic` simulation engine. It is a Docker-like resource and lifecycle
surface, not OS container isolation or arbitrary process execution. See
[`docs/lab-cli.md`](docs/lab-cli.md) for the complete Hub-to-instance workflow,
offline cache rules, diagnostics, and cleanup order.

`layout` is an OCI layout created with `lab pack`. Inventory and references are
transactional local metadata; tags do not push packages to a registry. Pruning
without `--dry-run` reclaims unreferenced, unoccupied packages and shared blobs
only when no retained package still needs them.

## CI and release delivery

Pull requests and `main` run the complete Rust workspace on Linux, macOS and
native Windows. Linux additionally runs the OCI registry integration tests.
Instance command tests capture stdout/stderr and bound each CLI invocation to
20 seconds, so detached workers cannot silently hang the job. Workflow tests
also have explicit deadlines and preserve registry diagnostics before cleanup.

PR release jobs validate the cargo-dist plan. The six release packages and
installers are built only for version tags. Regenerate the release workflow
with cargo-dist 0.32.0 after changing `dist-workspace.toml`; do not duplicate
release packaging in the native test lanes.

### Scoped remote camera publishing

A selected online Runner starts a camera through the authenticated streaming
`PublishMedia` RPC. Configure an absolute device-local `media_gateway.ffmpeg_binary`;
`ffmpeg_ca_file` is optional for a private development CA. The publisher uses the
configured H.264 path when present, copies video through RTMPS with certificate
and hostname verification, and stops when the RPC ends or the runtime shuts down.
Concurrent RPCs cannot create duplicate publishers for the same source.

Camera credentials remain on the selected device. FFmpeg receives its scoped
short-lived ingest URL in its process arguments; operators of multi-user hosts
must restrict local process inspection to the trusted device account. Diagnostic
logs emit fixed error categories and never raw FFmpeg stderr or target URLs.

### Instrument observations and motion

Runtime and instrument SDK 0.5 use `model_state.schema_version: 2`. The current
observation contains `model_id`, `run_id`, `revision`, `time_s`, scalar `values`
and a required `motion` map. Static instruments have an empty motion map. Each
continuous joint's declared `velocity_state` names a profile containing
`target_velocity` (rad/s), positive `slew_per_s` (rad/s²), and `stop_after_s`
(seconds until automatic stopping begins, or `null`). Profiles are bound to
numeric observed velocities. Version 1 observations are rejected.

All eight rotating instrument kinds use the same exact rate-limited motor
integral. The SDK integrates that trajectory only within the host's bounded
observation window, including geared counter-rotation and a pump's known
capacity cutoff followed by coasting. New observations reset the prediction.
Predicted transforms never change measured readouts. The portable asset's
structure declaration remains schema 1; no meshes or dimensions are rescaled
to animate a device.
