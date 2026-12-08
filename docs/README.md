# OpenSDL 文档中心

**OpenSDL（Open Self-Drive Lab）** 是面向自动化与自主化实验室（Self-Driving Lab）的分布式设备控制、数字孪生仿真与实验流编排底座。它通过统一的 Rust 引擎（`osdl-core`）、跨网段集群控制面（`labadm`）与可移植三维资产规范（`opensdl-assets`），将真实实验室中的机械臂、移液工作站、分析仪器、串口总线设备及多路相机接入 **LiyanLabs（立言实验室）** 的「实验室中台」「实验仿真」与「实验流程」。

---

## 快速导航：按角色选择阅读路径

### 1. 我要把实体实验室接入 LiyanLabs（实验室管理员 / 硬件工程师）

1. **[从零接入实验室快速指南](getting-started.md)**：选择部署形态（本机直连、单主机远程、多节点分布式集群），安装 `lab` / `labadm`，启动服务并连入 LiyanLabs「实验室中台」。
2. **[分布式集群部署与拓扑指南](cluster.md)**：使用 `labadm` 搭建 `control` + `worker` + `etcd` 集群，串联局域网交换机与 Tailscale 节点，配置节点资源监控与故障隔离。
3. **[账号认证、权限角色与成员管理](account-authentication.md)**：绑定实验室所有者（Owner）账号，通过本机 CLI 授权或撤销成员（`viewer` / `operator` / `admin`），在「实验室中台 → 设置」修改实验室图标、名称、描述并查看实时在线成员列表。
4. **[配对电脑与纯本地认证模式](paired-authentication.md)**：在不依赖账号体系的独立环境中使用单次邀请码（`opensdl-pair-v1.`）完成双向 TLS 电脑配对。
5. **[硬件设备与视觉媒体接入全手册](hardware-integration.md)**：配置 PRCXI SC9300 移液工作站、Elite ES66 机械臂与夹爪、JLM QX96M qPCR 仪、ESP-NOW / RS-485 总线设备、ONVIF PTZ 摄像机、Orbbec Gemini 335 深度相机及 SRS RTMPS 实时视频推流。

### 2. 我要操作单台仪器或验证硬件配方（现场调试工程师）

- **[硬件调试配方索引（Recipes）](recipes/README.md)**
  - [Elite ES66 六轴机械臂状态采样、笛卡尔直线运动与关节微调](recipes/elite-es66.md)
  - [JLM QX96M 实时荧光定量 PCR 仪状态与运行监控](recipes/qx96m.md)
  - [ONVIF 网络摄像机、V4L2 USB 相机与 SRS 远程直播网关](recipes/media-gateway.md)
  - [ChinWe 五设备分离工作站（3 台注射泵 + 搅拌电机 + 排液阀）](recipes/chinwe-station.md)
  - [Runze SY-03B 注射泵单机控制](recipes/runze-single-pump.md)
  - [共享总线清单（Bus Manifest）校验](recipes/bus-manifest.md)
  - [Emm V5.0 步进电机往返辨识](recipes/emm-motor-roundtrip.md) · [定时搅拌配方](recipes/stir-10s.md) · [分液漏斗排液阀控制与安全边界](recipes/drain-funnel.md)

### 3. 我要使用数字孪生仿真、三维资产与实验流（科研人员 / 算法与资产开发者）

- **[`lab` 资产、容器化缓存与仿真实例工作流](lab-cli.md)**：从 OpenSDL Hub 搜索并拉取三维仪器资产（OpenUSD / GLB），使用本地 `daemon` 构建、拆分、校验并运行确定性 `kinematic` 仿真实例。
- **[本地数字孪生仿真模式](recipes/simulation-mode.md)**：无需物理硬件即可启动 22 种内置虚拟仪器，与 LiyanLabs「实验仿真」3D 场景和「实验流程」无缝联动。

### 4. 我要了解系统架构、演进规划或参与开发（核心贡献者）

- **[系统架构与未来演进蓝图](architecture.md)**：引擎、传输层、协议适配器、媒体网关与自主实验（Self-Driving Lab）未来路线图。
- **[客户端/服务端（C/S）生命周期架构](cs-architecture.md)**：`osdl-core`、`osdl-proto`、`osdl-server` 与 `lab-cli` 的进程边界与状态同步机制。
- **[分布式集群架构与一致性边界](architecture/cluster.md)**：基于 etcd v3 线性一致性目录、mTLS 角色隔离与按需工作节点路由的设计规范。
- **[CLI 发布流程](releases.md)** 与 **[已知问题与工程边界](known-issues.md)**。
