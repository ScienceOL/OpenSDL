# 硬件设备与视觉媒体接入全手册

本文档汇总当前 OpenSDL（`osdl-core`）支持的全部物理仪器驱动、通信传输层（Transport）、协议适配器（ProtocolAdapter）以及相机直播媒体网关的完整配置方法。无论是单机运行 `lab serve --config devices.yaml`，还是在分布式集群工作节点运行 `labadm --cluster-config worker.yaml join --config devices.yaml`，均使用同一套设备配置结构。

---

## 1. 接入方式与驱动选型总览

| 仪器类别 | 典型设备型号 | 配置字段 / 适配器 | 物理链路与传输层 | 支持能力 |
| --- | --- | --- | --- | --- |
| **全自动移液工作站** | PRCXI SC9300 | `sc9300_instruments` (`prcxi.sc9300`) | USB / RS-232 串口直连 | 读取状态/位置/遥测、XYZ 绝对移动与点动、吸液/排液、装载/卸载吸头、限位校准 |
| **六轴协作机械臂** | Elite ES66（含夹爪） | `elite_robots` (`elite.es66`) | 局域网 TCP（`:29999` / `:30004` / `:30020`） | 控制器/安全状态、TCP 位姿与六轴关节角实时采样、`move_xyz` 直线运动、`jog_joint` 关节微调 |
| **qPCR 分析仪** | JLM QX96M（8×12 孔） | `qx96m_instruments` (`jialeme.qpcr`) | 局域网 TCP + 8 字节本地密钥 | 仪器序列号/固件读取、运行状态（空闲/运行中）持续监测 |
| **ESP-NOW 无线总线** | Runze 注射泵、Emm 步进电机、LaiYu 三轴滑台、SOPA 移液器 | `espnow_dongles` + `mac_assignments` + `buses` (`unilabos`) | USB-CDC Dongle ↔ ESP-NOW ↔ RS-485 总线 | 单无线节点挂载多台 RS-485 仪器，毫秒级低延迟控制 |
| **WiFi MQTT 串口桥** | Runze SY-03B、大龙搅拌器、XKC 液位传感器 | `mqtt` + `adapters` (`unilabos`) | WiFi ↔ 嵌入式 MQTT (`:1883`) ↔ UART/RS-485 | mDNS 自动发现母机，透明转发串口字节 |
| **网络云台摄像机** | ONVIF 兼容 IPC（如 JZT31 系列） | `media_sources` (`kind: onvif_camera`) | 局域网 RTSP + ONVIF HTTP | H.264 实时视频流、云台方向点动（`ptz_move` / `ptz_stop`）、安全快照（`snapshot`） |
| **USB 视觉/深度相机** | Orbbec Gemini 335、UVC 相机 | `media_sources` (`kind: v4l2_camera`) + `read_only_devices` (`v4l2_depth_camera`) | Linux V4L2 USB 接口 | 按需采集并推送 H.264 彩色实时画面，探测 `Z16` 深度流与彩色流就绪状态 |
| **通用 TCP 仪器探测** | 任意具备固定 TCP 端口的网络仪器 | `worker.yaml` 中的 `read_only_devices` (`type: tcp`) | 局域网 TCP 握手探测 | 每 30 秒自动探测在线/离线状态并汇总至实验室设备清单 |

---

## 2. 专有协议与工控仪器配置

### 2.1 PRCXI SC9300 全自动移液工作站

SC9300 通过工作节点上的串口（Linux 下推荐绑定 `/dev/serial/by-id/...` 或固定 `/dev/ttyUSB*`）接入：

```yaml
sc9300_instruments:
  - id: sc9300
    port: /dev/ttyUSB0
```

- **设备标识**：注册为 `prcxi.sc9300`（在集群模式下显示为 `<worker>:sc9300`，例如 `lab-ctl:sc9300`）。
- **核心动作（Actions）**：
  - **状态与位置**：`read_status`（读取状态）、`read_position`（读取单轴位置）、`telemetry`（读取全轴坐标与控制器状态）、`device_info`（读取固件与设备信息）。
  - **运动控制**：`move_to`（移动到指定坐标）、`jog`（单轴相对点动）、`stop`（停止当前操作）、`home`（归位）、`wait_idle`（等待运动完成）。
  - **液体与吸头操作**：`aspirate`（吸液）、`dispense`（排液）、`load_tip`（装载吸头）、`eject_tip`（卸载吸头）。
  - **校准与限位**：`probe_limit`、`calibrate`。

### 2.2 Elite ES66 六轴协作机械臂

机械臂与工作节点通过局域网交换机连接。引擎通过 Elite Dashboard（TCP `29999`）校验型号，并通过 RTSI v1（TCP `30004`）每 30 秒采样位姿与关节状态：

```yaml
elite_robots:
  - id: elite-es66
    host: 192.168.1.200
    motion_task: opensdl-xyz.task
    joint_jog: true
```

- **只读遥测**：仅配置 `id` 与 `host` 时即支持 `status` 动作，返回控制器状态、安全模式、基座坐标系下的 TCP 位姿（`position_m: [x, y, z]`、`rotation_vector_rad: [rx, ry, rz]`）以及 `J1`–`J6` 弧度角。
- **开启运动控制（`move_xyz` 与 `jog_joint`）**：
  1. 在示教器上新建名为 `opensdl-xyz.task` 的任务，包含一个 Script 节点，内容为 [`docs/recipes/configs/opensdl-xyz.script`](recipes/configs/opensdl-xyz.script)：
     ```python
     interpreter_mode(clearQueueOnEnter = True, clearOnEnd = True)
     ```
  2. 在控制器上启动该任务使其进入解释器等待模式（监听 TCP `30020`）。
  3. 配置 `motion_task: opensdl-xyz.task` 启用 `move_xyz`（基座坐标系直线运动，限速 `0.05 m/s`，到位精度校验 `1 mm`）；确认固件支持六轴 `movej` 后配置 `joint_jog: true` 启用 `jog_joint`（单次微调幅度严格限定在 `0.005`–`0.10 rad`，限速 `0.10 rad/s`，到位精度校验 `0.002 rad`）。
  4. 详细说明见 [`docs/recipes/elite-es66.md`](recipes/elite-es66.md)。

### 2.3 JLM QX96M 实时荧光定量 PCR 仪

QX96M 通过内网 TCP 接入，并使用 8 字节 ASCII 密钥文件完成协议握手机制：

```yaml
qx96m_instruments:
  - id: jlm-qpcr
    endpoint: 192.168.1.160:6666
    key_file: /etc/opensdl-cluster/worker/qx96m.key
```

- **权限要求**：`key_file` 必须仅对运行 OpenSDL 的系统服务账户可读（`0600`），严禁写入命令行参数或公开仓库。
- **核心动作**：`device_info`（查询序列号、固件版本与孔板规格）与 `run_status`（查询当前实验状态为空闲或运行中）。详见 [`docs/recipes/qx96m.md`](recipes/qx96m.md)。

### 2.4 工作节点只读设备探测（TCP 与 USB 深度相机）

在集群工作节点的 `worker.yaml` 中，可通过 `read_only_devices` 注册尚未开启写控制或由独立采集链路管理的设备（如 Orbbec Gemini 335 深度相机的数据接口）：

```yaml
read_only_devices:
  - id: gemini-335-depth
    device_type: v4l2.depth_camera
    description: Orbbec Gemini 335 深度与彩色能力探测
    probe:
      type: v4l2_depth_camera
      depth_device: /dev/v4l/by-id/usb-Orbbec_Orbbec_Gemini_335-video-index0
      color_device: /dev/v4l/by-id/usb-Orbbec_Orbbec_Gemini_335-video-index2
  - id: network-instrument
    device_type: vendor.instrument
    description: 局域网仪器 TCP 端口可达性
    probe:
      type: tcp
      address: 192.168.1.180:502
```

---

## 3. 无线与串口总线设备（UniLabOS 驱动生态）

OpenSDL 内置 UniLabOS 协议适配器（加载 `registry/unilabos/*.yaml`）及常用串口/Modbus-RTU 驱动编解码器（`runze`、`emm`、`laiyu_xyz`、`sopa`、`xkc`）。

### 3.1 ESP-NOW 无线总线网关（一拖多 RS-485 站点）

将 ESP-NOW USB Dongle 插入主机串口，配合 LilyGO T-CAN485 等子节点，无需实验室 WiFi 即可建立 1–3 ms 低延迟无线串口总线。通过 `mac_assignments` 与 `buses` 清单，单个无线子节点可同时挂载多台不同地址的 RS-485 设备：

```yaml
mqtt: ~

adapters:
  - type: unilabos
    registry_path: /opt/opensdl/current/registry/unilabos

espnow_dongles:
  - port: /dev/ttyACM0
    baud_rate: 115200

mac_assignments:
  A4F00FD87478: syringe_pump_with_valve.runze.SY03B-T06
  A4F00FD8555C: bus.laiyu_xyz.station1

buses:
  - match_hardware_id: syringe_pump_with_valve.runze.SY03B-T06
    devices:
      - local_id: pump-1
        device_type: syringe_pump.chinwe.pump1
        role: syringe_pump
      - local_id: motor-4
        device_type: stepper_motor.chinwe.emm4
        role: stirrer
      - local_id: motor-5
        device_type: stepper_motor.chinwe.emm5
        role: drain_valve
  - match_hardware_id: bus.laiyu_xyz.station1
    devices:
      - local_id: axis-x
        device_type: stepper_motor.laiyu_xyz.X
        role: stepper_motor
      - local_id: pipette
        device_type: pipette.sopa.YYQ
        role: pipette
```

完整示例见 [`docs/recipes/chinwe-station.md`](recipes/chinwe-station.md) 与 [`docs/recipes/configs/two-stations.yaml`](recipes/configs/two-stations.yaml)。

### 3.2 WiFi + MQTT 串口桥接

当使用 ESP32 WiFi 子节点（`firmware/esp32-cpp`）时，在配置文件中启用 `mqtt`，将 `host` 绑定到工作节点连接仪器网段的网卡地址：

```yaml
mqtt:
  host: 192.168.1.10
  port: 1883
  client_id: osdl-mother
  keepalive_secs: 30

adapters:
  - type: unilabos
    registry_path: /opt/opensdl/current/registry/unilabos
```

---

## 4. 视觉相机与实时视频流网关

OpenSDL 支持两类相机视频源：**ONVIF 网络摄像机（`onvif_camera`）** 与 **Linux V4L2 本地 USB 相机（`v4l2_camera`）**。

### 4.1 相机与媒体网关配置示例

在连接相机的节点（例如直接挂载 ONVIF 相机的 `gamma` 节点，或挂载 Orbbec Gemini 335 USB 相机的 `scienceol` 节点）配置 `media_gateway` 与 `media_sources`：

```yaml
media_gateway:
  advertise_host: 127.0.0.1
  mediamtx_binary: /usr/local/bin/mediamtx
  ffmpeg_binary: /usr/bin/ffmpeg
  # 若推流目标使用内网自签 CA（如本地 Dev 环境 rtmps://liyanlabs.local:11935），指定受信任 CA 证书路径：
  ffmpeg_ca_file: /etc/opensdl-cluster/certs/dev-root-ca.pem

media_sources:
  # 1. 局域网 ONVIF 网络摄像机（带云台控制与快照）
  - kind: onvif_camera
    id: cam131
    description: 实验台全景摄像机
    rtsp_main: rtsp://USER:PASSWORD@192.168.1.131:554/ch01.264
    rtsp_sub: rtsp://USER:PASSWORD@192.168.1.131:554/ch01_sub.264
    h264_transcode: false
    rtsp_transport_tcp: true
    control:
      onvif_url: http://192.168.1.131:80/onvif/device_service
      username: USER
      password: PASSWORD

  # 2. Linux V4L2 USB 相机（如 Orbbec Gemini 335 彩色流）
  - kind: v4l2_camera
    id: gemini-335
    description: Orbbec Gemini 335 视觉相机
    device: /dev/v4l/by-id/usb-Orbbec_Orbbec_Gemini_335-video-index0
    width: 640
    height: 480
    frames_per_second: 30
```

### 4.2 实时画面传输机制与排障清单

当用户在 LiyanLabs「实验室中台」点击某个摄像头查看实时画面时，系统按以下链路建立按需直播流：

1. **客户端请求授权推流令牌**：LiyanLabs 客户端向后端请求当前环境的短效加密推流地址（如 Dev 环境 `rtmps://liyanlabs.local:11935/live/<stream>?token=...`，Test 环境 `rtmps://srs.test.liyanlabs.com:11935/live/...`）。
2. **Runner 发起 `PublishMedia` 流式 RPC**：客户端所属 Runner 调用 OpenSDL 控制面（或独立节点）的 `PublishMedia`。在集群模式下，控制面校核其 `control.yaml` 中 `account_gateway.media_relay` 的主机/端口与请求目标完全一致后，将 `PublishMedia` 转发给实际持有该相机的 Worker 节点（例如 `gamma` 或 `scienceol`）。
3. **Worker 节点启动按需 FFmpeg 推流**：
   - 对于 `onvif_camera`，Worker 从本机 MediaMTX（或子码流）拉取 H.264 视频并通过 RTMPS 推送至 SRS，不重复转码（`-c:v copy`）。
   - 对于 `v4l2_camera`，Worker 打开 `/dev/v4l/...` 设备，使用 `libx264` 实时编码并推送至 SRS。
   - 当用户关闭摄像头画面或断开连接时，`PublishMedia` 流结束，Worker 立即终止对应的 FFmpeg 进程，释放相机与带宽。

#### 常见画面连接失败原因与排查方法

| 现象 | 根因定位 | 解决方案 |
| --- | --- | --- |
| 所有摄像头均提示「画面连接失败」且瞬间返回 | 控制面 `control.yaml` 的 `account_gateway.media_relay` 与当前登录环境（Dev / Test / UAT / Prod）的 SRS 地址不一致 | 确认 `media_relay` 与所登录的 LiyanLabs 环境严格匹配（例如连接本地 Dev 时设为 `rtmps://liyanlabs.local:11935`，连接 Test 时设为 `rtmps://srs.test.liyanlabs.com:11935`）。 |
| 控制面已放行，但数秒后报错画面连接失败 | 持有相机的 Worker 节点无法解析或连通 SRS 的 RTMPS 端口（如 `liyanlabs.local:11935`），或缺少 Dev 自签 CA 证书 | 1. 在所有相机所在 Worker 节点（如 `gamma`、`scienceol`）测试到 SRS 端口的连通性；若 SRS 运行在开发机本机，可通过 Tailscale + 端口转发将 Worker 的 `liyanlabs.local:11935` 路由至开发机 `127.0.0.1:11935`。<br>2. 在 Worker 的 `devices.yaml` 中配置 `media_gateway.ffmpeg_ca_file` 指向受信根证书。 |
| ONVIF 相机在线，但云台正常、画面黑屏 | MediaMTX 未启动或 RTSP 端口被占用，或相机输出 HEVC 而未开启 H.264 | 检查相机主/子码流编码格式是否为 H.264（或在配置中设 `h264_transcode: true`），并用 `ffprobe -rtsp_transport tcp rtsp://127.0.0.1:8554/<id>` 检查本地 MediaMTX。 |
| `v4l2_camera` 启动推流失败 | 服务运行账户无 `/dev/video*` 权限，或设备路径随插拔变化 | 将服务用户加入 `video` 组（`usermod -aG video opensdl`），并始终使用 `/dev/v4l/by-id/...` 或 `/dev/v4l/by-path/...` 固定路径。 |
