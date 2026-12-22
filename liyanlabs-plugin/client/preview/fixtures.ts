import type {
  LaboratoryProfile,
  OsdlDevicesResponse,
} from "../shared/contract";
import type { RuntimeConfig } from "../shared/hooks/useRuntimeSettings";

export const config: RuntimeConfig = {
  connection: {
    mode: "remote",
    endpoint: "100.64.0.9:50051",
    auth: "account",
  },
  instance: "opensdl-preview",
  registry_path: "",
  espnow_gateway_ports: [],
  config_path: null,
};
export const laboratory: LaboratoryProfile = {
  name: "自动化研究",
  description: "用于化学合成、仪器联动和过程监控。",
  revision: "d4add7ae-7fc9-45c5-bfaf-4e960aba43a7",
  writable: true,
};
const timestamp = Date.UTC(2026, 9, 19, 8) / 1000;
export const devices: OsdlDevicesResponse = {
  workers: [
    {
      id: "gamma",
      available: true,
      os: "linux",
      cpu_percent: 23,
      memory_used_bytes: 4 * 2 ** 30,
      memory_total_bytes: 16 * 2 ** 30,
    },
    {
      id: "lab-ctl",
      available: true,
      os: "windows",
      cpu_percent: 8,
      memory_used_bytes: 3 * 2 ** 30,
      memory_total_bytes: 8 * 2 ** 30,
    },
    { id: "scienceol", available: false },
  ],
  cameras: [
    { id: "cam131", description: "实验台摄像头" },
    { id: "cam53", description: "反应区摄像头" },
  ],
  devices: [
    ...[1, 2, 3].map((id) => ({
      device_id: `espnow:30EDA0B65B38:pump-${id}`,
      device_type: "syringe_pump.chinwe.pump2",
      role: "syringe_pump",
      description: `ChinWe Syringe Pump ${id}`,
      online: true,
      actions: [
        {
          name: "get_status",
          description: "读取状态",
          params_schema: { type: "object", properties: {} },
        },
      ],
      last_status: {
        device_id: `espnow:30EDA0B65B38:pump-${id}`,
        timestamp,
        properties: { status: "Idle", volume: 12.5, unit: "mL" },
      },
    })),
    ...[
      {
        id: 4,
        role: "stirrer",
        description: "ChinWe Emm V5.0 Stepper Motor 4",
      },
      {
        id: 5,
        role: "drain_valve",
        description: "ChinWe Emm V5.0 Stepper Motor 5",
      },
    ].map(({ id, role, description }) => ({
      device_id: `espnow:30EDA0B65B38:motor-${id}`,
      device_type: "stepper_motor.chinwe.emm4",
      role,
      description,
      online: true,
      actions: [
        {
          name: "get_status",
          description: "读取状态",
          params_schema: { type: "object", properties: {} },
        },
      ],
      last_status: {
        device_id: `espnow:30EDA0B65B38:motor-${id}`,
        timestamp,
        properties: { position: 11555817, status: "ack" },
      },
    })),
    {
      device_id: "cam53",
      device_type: "camera",
      description: "实验室摄像头",
      online: false,
      actions: [
        { name: "snapshot", description: "Camera snapshot" },
        { name: "ptz_move", description: "Move camera" },
      ],
      last_status: null,
    },
  ],
};
