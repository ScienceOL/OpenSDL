# OpenSDL Architecture

## System Overview

OpenSDL is a distributed laboratory control, digital-twin simulation, and workflow execution system. It connects physical instruments and cameras across standalone hosts or multi-node clusters (`labadm`), and exposes a unified gRPC contract (`osdl.v1` / `osdl.cluster.v1`) to **LiyanLabs** (**实验室中台**, **实验仿真**, and **实验流程**), the `lab` CLI, and AI agents.

```
                LiyanLabs (实验室中台 / 实验仿真 / 实验流程) · `lab` / `labadm` CLI
                                         │
                   gRPC (Account Ed25519 / Paired mTLS / Cluster mTLS)
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│          Control Plane (`labadm serve` + etcd v3) or Standalone `lab serve`      │
│   - Account RBAC (`owner`/`admin`/`operator`/`viewer`) & live member directory   │
│   - Laboratory profile (`icon`, `name`, `description`)                           │
│   - Worker routing (`<worker>:<device_id>`), node telemetry & media relay guard  │
└────────────────────────────────────────┬─────────────────────────────────────────┘
                                         │ mTLS per worker (or in-process)
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│                         Worker Node (`OsdlEngine` in Rust)                       │
│                                                                                  │
│  ┌──────────────────────────┐  ┌──────────────────────┐  ┌────────────────────┐ │
│  │  Protocol Adapters &     │  │   Transport Layer    │  │   Media Gateway    │ │
│  │  Native Drivers          │  │                      │  │                    │ │
│  │  - unilabos (Runze, Emm, │  │ - EspNowDongle (USB) │  │ - ONVIF RTSP/PTZ   │ │
│  │    LaiYu XYZ, SOPA, XKC) │  │ - DirectSerial (USB) │  │ - V4L2 USB/Depth   │ │
│  │  - sc9300 (PRCXI)        │  │ - MqttSerial (WiFi)  │  │ - MediaMTX +       │ │
│  │  - elite (ES66 RTSI/TCP) │  │ - TCP (RTSI/Private) │  │   FFmpeg RTMPS     │ │
│  │  - qx96m (JLM qPCR)      │  │ - Simulation (22+    │  │ - Scoped snapshots │ │
│  │  - onvif (PTZ/Snapshot)  │  │   kinematic models)  │  │                    │ │
│  └──────────────────────────┘  └──────────────────────┘  └────────────────────┘ │
│                                                                                  │
│  SQLite WAL Event & Command Store · Embedded MQTT Broker (`rumqttd`) · mDNS     │
└──────────────────────────────────────────────────────────────────────────────────┘
```

## Transport Layer

The Transport layer separates **how bytes reach devices** from **what bytes mean**:

```
ProtocolAdapter: set_temperature(80) → [FE B1 01 50]  (WHAT)
                                             │
Transport:                                   ▼          (HOW)
  MqttSerial  → MQTT → ESP32 → RS-485 → device
  DirectSerial → /dev/ttyUSB0 → device
  Tcp         → TCP socket → device
  ESP-NOW     → radio → ESP32 → device (future)
```

Each `Device` has a `transport_id` that identifies its transport:
- MQTT serial: the node ID (e.g., `"pump-01"`)
- Direct serial: the port path (e.g., `"/dev/ttyUSB0"`)
- TCP: the host:port (e.g., `"192.168.1.50:502"`)

### Transport Comparison

| Transport | Latency | Use Case | Extra Hardware |
|-----------|---------|----------|----------------|
| **EspNowDongle** | 1-3ms | Low-latency wireless RS-485 bus (`mac_assignments` + `buses`), no WiFi needed | ESP32-S3 USB dongle + T-CAN485 node |
| **MqttSerial** | 5-20ms | RS-485/232 devices via ESP32 WiFi bridge | ESP32 (\$3) + transceiver (\$1) |
| **DirectSerial** | < 1ms | USB/RS-232 instruments plugged into worker (`sc9300`, USB-RS485) | None |
| **TCP** | 1-5ms | Elite ES66 (`:29999`/`:30004`/`:30020`), JLM QX96M (`:6666`), ONVIF | Ethernet switch |
| **Simulation** | Deterministic | 22+ built-in kinematic virtual instruments & OCI Hub assets | None |

## Node (ESP32)

Nodes are **dumb serial-to-MQTT bridges**. No drivers, no protocol parsing, no OS.

Minimal firmware (~220 lines C++):
- Boot → WiFi connect → mDNS discover mother → MQTT connect
- Publish registration: `osdl/nodes/{node_id}/register { hardware_id, baud_rate }`
- Subscribe `osdl/serial/{node_id}/tx` → write bytes to UART
- UART receive → publish `osdl/serial/{node_id}/rx`
- Periodic heartbeat: `osdl/nodes/{node_id}/heartbeat`

Hardware: ESP32-S3 (~\$3) + RS-485 transceiver (~\$1) + PCB. Can be built as a small dongle.

### mDNS Auto-Discovery

Nodes automatically discover the mother node via mDNS:

```
Mother advertises: _osdl._tcp.local  (port 1883)
Node queries:     _osdl._tcp.local  → gets mother IP
                   → connects to MQTT broker
```

No hardcoded IPs needed. If mDNS fails, the node falls back to a static IP from config.

## ProtocolAdapter Design

A ProtocolAdapter abstracts a **device driver ecosystem**, not individual devices.

```
What a ProtocolAdapter knows:

UniLabOS Adapter:
  ├── YAML format:  how to parse registry/unilabos/*.yaml
  │                  → extract device capabilities, action schemas, status types
  ├── Encode:       action + params → serial bytes (Rust codec per driver)
  ├── Decode:       serial bytes → status properties (HashMap)
  └── Match:        hardware_id → DeviceMatch (type, description, actions)

Example — Runze syringe pump codec:
  encode("initialize", {})          → "/1ZR\r\n"
  encode("set_position", {pos:12.5}) → "/1A3000R\r\n"
  decode("`3000\n")                 → { status: "Idle", position: 12.5 }
```

## Data Flow

### Command Execution (application → device)

```
Host application calls engine.send_command(cmd)
  → OsdlEngine finds Device by device_id
  → Routes to correct ProtocolAdapter (by device.adapter)
  → Adapter encodes command into raw bytes
  → Engine looks up Transport by device.transport_id
  → Transport.send(bytes) delivers bytes to device
  → Device executes
```

### Device Status Reporting (device → application)

```
Device sends response bytes
  → Transport receives bytes (MQTT RX / serial read / TCP read)
  → Engine.handle_transport_rx(transport_id, bytes)
  → Finds matching Device by transport_id
  → ProtocolAdapter decodes bytes → status properties
  → OsdlEvent::DeviceStatus emitted
  → Host application receives via event channel
```

### Node Registration (first boot, MQTT serial only)

```
Node boots
  → WiFi connect → mDNS discover → MQTT connect
  → Publish: osdl/nodes/{node_id}/register { hardware_id, baud_rate }
  → Engine creates MqttSerialTransport for this node
  → Looks up hardware_id in ProtocolAdapters
  → Creates Device with transport_id = node_id
  → OsdlEvent::DeviceOnline emitted
```

## Event Store (SQLite)

All events are logged to an append-only SQLite database (WAL mode) for forensic replay:

- **Events**: device online/offline, status updates, unknown nodes
- **Commands**: every command sent with full parameters
- **Serial bytes**: raw TX/RX bytes with direction and timestamp

Queryable by event type, device ID, and time range.

## MQTT Topic Convention

```
# Node management
osdl/nodes/{node_id}/register              # node → mother: hardware ID, baud rate
osdl/nodes/{node_id}/heartbeat             # node → mother: alive ping

# Serial byte tunneling
osdl/serial/{node_id}/tx                   # mother → node: bytes to write to UART
osdl/serial/{node_id}/rx                   # node → mother: bytes read from UART

# Device-level (after mother parses serial responses via driver)
osdl/devices/{device_id}/status            # mother publishes parsed device status
osdl/devices/{device_id}/online            # retained + LWT
```

## Integration with Liyan Labs

Liyan Labs Desktop supervises a standalone `lab serve` process:

```
Liyan Labs Cloud → WebSocket → Runner (gRPC client) → `lab serve` → Transport → Device
```

- The Electron main process starts, monitors, and stops `lab serve`.
- `liyanlabs-runner` depends only on `osdl-proto` behind `feature = "osdl"`.
- The Runner connects to the configured gRPC endpoint and forwards commands and
  `OsdlEvent` data over its existing cloud WebSocket.
- `osdl-core` and `osdl-server` remain in the standalone OpenSDL process.

## Wireless Communication Options

### Current: WiFi + MQTT (via ESP32 node)

| Component | Typical Latency | Worst Case |
|-----------|----------------|------------|
| WiFi (same LAN) | 1-5ms | 50-500ms (interference) |
| MQTT QoS 1 | 2-10ms | 100ms+ |
| TCP reconnect | — | 3-10s |
| **Total** | **5-20ms** | **500ms - 10s** |

Sufficient for most lab devices (pumps, heaters, stirrers) whose mechanical response time is 100ms+.

### Future: ESP-NOW (planned)

ESP-NOW uses raw 802.11 frames (vendor-specific Action Frames) for MAC-to-MAC communication, bypassing the entire WiFi/IP/TCP/MQTT stack:

```
WiFi+MQTT: [802.11] → [IP] → [TCP] → [MQTT] → payload  (~100B overhead, stateful)
ESP-NOW:   [802.11] → [ESP-NOW header] → payload        (~30B overhead, stateless)
```

- **1-3ms latency**, minimal jitter
- No WiFi router, no broker, no TCP connections
- 250 bytes/packet (plenty for serial commands)
- Requires one ESP32 as USB dongle on the mother node

Architecture with ESP-NOW:

```
子機 (ESP32) ──ESP-NOW──▶ Gateway (ESP32) ──USB Serial──▶ Mother Node
                                                           │
                                                    EspNowTransport
```

### When to Use Which

| Scenario | Recommended Transport |
|----------|----------------------|
| General lab automation (pumps, heaters) | WiFi + MQTT |
| Low-latency closed-loop control (PID < 50ms) | ESP-NOW or Direct Serial |
| Network instruments (Modbus TCP, SCPI) | TCP |
| USB devices on mother node | Direct Serial |
| Emergency stop (E-Stop) | ESP-NOW (no connection to lose) |

## Security Considerations

- Account mode (`--auth account`) verifies short-lived Ed25519 assertions issued by the bound LiyanLabs environment, enforces role-based access control (`owner`, `admin`, `operator`, `viewer`), and exposes a live member directory (`ListAccountMembers`).
- Paired-computer mode (`--auth public-key`) uses one-time `opensdl-pair-v1.` invitations and pinned P-256 client certificates without requiring a cloud account.
- Cluster mode (`labadm`) isolates operator, control-plane, worker, and etcd trust roots with mutual TLS.
- Driver code is from the local registry — mother controls what gets loaded
- Event store provides complete audit trail of all commands and responses

---

## Roadmap & Future Vision (演进路线与未来规划)

OpenSDL 的长期目标是构建一套开箱即用、软硬一体、安全可验证的 **自主驱动实验室操作系统（Self-Driving Lab OS）**。整体演进分为四个阶段：

### 第一阶段：统一设备底座、分布式集群与数字孪生工作台（已交付）
- **跨节点分布式集群**：通过 `labadm`、etcd v3 与双向 TLS 将多台工作节点（如串口工作站节点、局域网交换机主节点、USB 视觉节点）汇聚为统一的实验室控制入口。
- **账号与配对双轨认证**：支持 LiyanLabs 账号绑定、四级 RBAC 权限（`owner` / `admin` / `operator` / `viewer`）、实验室图标/名称/简介自定义及在线成员实时名录，同时支持离线环境下的单次邀请码公钥配对。
- **多协议硬件与低延迟直播**：原生支持 PRCXI SC9300 移液工作站、Elite ES66 机械臂与夹爪、JLM QX96M qPCR 仪、ESP-NOW 一拖多 RS-485 总线（Runze 注射泵、Emm 步进电机、LaiYu XYZ、SOPA 移液器）、ONVIF 云台相机与 Linux V4L2 深度相机按需 RTMPS 推流。
- **数字孪生与实验流编排**：内置 22 种可验证运动学（`kinematic`）虚拟仪器与 OpenSDL Hub OCI 资产缓存，支持在 LiyanLabs「实验室中台」「实验仿真」「实验流程」中完成从 AI 生成方案、人工审阅确认到仿真/实体执行的完整工作流。

### 第二阶段：指令闭环确认、硬件安全互锁与一键资产发布（近期规划）
- **端到端指令完成态关联（Command Completion Correlation）**：在各协议编解码器（Runze、Emm V5.0、SC9300 等）中实现应答帧与派发指令 ID 的精确关联，使 `SendCommand` 从当前的 `PENDING`（已派发）演进为可观测物理完成态（`Succeeded` / `Failed` / `Cancelled`），并在此基础上实现排空在途指令的 `Shutdown.graceful` 优雅停机。
- **编码器实时位置追踪与标定软限位（Calibrated Safety Interlocks）**：为步进电机阀门与滑台引入总线清单级的开合脉冲标定（`open_pulses` / `closed_pulses`）与实时位置追踪，在驱动层拒绝超程指令（返回 `failed_precondition`），防止机械堵转或丢步。
- **通用总线探测 RPC（`lab probe`）**：将目前独立的底层硬件扫描工具（如 `espnow_probe`、`chinwe_scan`、`laiyu_scan`）收敛为受权限管控的标准诊断命令，支持新硬件接入时的在线地址扫描与链路自检。
- **一条命令完成 Hub 资产发布**：打通 OCI Registry 推送、GLB 预览上传与 OpenSDL Hub 目录准入，提供可断点重试的 `lab publish` 流程。

### 第三阶段：多机协同调度、可复现场景锁文件与高保真物理引擎（中期规划）
- **多仪器空间协同与样品转运编排**：建立机械臂（如 Elite ES66 + 夹爪）与移液工作站（SC9300）、分析仪器（QX96M qPCR、UV–Vis）之间的统一空间坐标系与交接位点（Handoff Pose）协议，支持跨仪器耗材转运、防碰撞路径校验与共享工位互斥锁。
- **可复现的实验室场景组合与依赖锁定（Scene Lockfile）**：定义类型化的多设备场景组合清单与 SHA-256 依赖锁文件，在仿真与实体实验室之间固定仪器拓扑、容器槽位与动作契约。
- **多物理与机器人仿真后端适配**：在现有 `kinematic` 确定性引擎之外，按统一 `SimulationConfig.engine` 契约接入 MuJoCo、NVIDIA Isaac Sim 与 Rapier 刚体/流体动力学后端，用于机械臂抓取轨迹规划与液体操作仿真验证。

### 第四阶段：视觉-分析多模态感知与 AI 闭环自主实验（远期愿景）
- **深度相机与视觉反馈闭环**：将 Orbbec Gemini 335 等 RGB-D 深度相机的点云/深度观测与实时画面纳入实验流校验节点，自动识别耗材摆放位姿、枪头挂载状态、液面高度、分层界面与颜色/沉淀变化，在异常发生时自动触发暂停并请求人工介入。
- **实验读数驱动的自主迭代（Closed-Loop Self-Driving Lab）**：将 qPCR 荧光扩增曲线、紫外可见光谱等仪器实测输出实时回传给 LiyanLabs 实验智能体，结合贝叶斯优化（Bayesian Optimization）与主动学习算法自动生成下一轮参数修正草案，在人工审批的安全护栏内实现“假设 → 编排 → 仿真预演 → 实体执行 → 多模态观测 → 下一轮优化”的科学发现闭环。
