import { useEffect, useState } from "react";
import {
  createPreviewContext,
  type PluginUIPreviewDefinition,
} from "./previewContext";
import { Presentation } from "../shared/Presentation";
import { encodeOpenSDLToolResult } from "../shared/core/opensdlClient";
import { registerResources, type OpenSDLContext } from "../shared/runtime";
import { setHubOrigin } from "../shared/service/hubService";
import { configureAssets } from "../web/assets";
import { bindDeviceModelThumbnailLifetime } from "../web/deviceModelThumbnails";
import { LaboratoryView } from "../web/LaboratoryView";
import {
  defaultRuntimeConfig,
  type RuntimeConfig,
} from "../shared/hooks/useRuntimeSettings";
import type { LaboratoryProfile, RuntimeStatus } from "../shared/contract";
import { createPreviewCameras } from "./camera";
import { config, devices, laboratory } from "./fixtures";
import "virtual:liyanlabs-preview.css";

type Scenario =
  | "connection"
  | "connection-paired"
  | "connection-paired-revoked"
  | "connection-local"
  | "loading"
  | "error"
  | "devices"
  | "inventory-loading"
  | "empty";
function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}
function story(scenario: Scenario) {
  return function ScenarioView() {
    const [context, setContext] = useState<OpenSDLContext | null>(null);
    useEffect(() => {
      const revoked = scenario === "connection-paired-revoked";
      let state = ["devices", "inventory-loading", "empty"].includes(scenario)
        ? "running"
        : revoked
          ? "configured"
          : "stopped";
      let lastError: RuntimeStatus["last_error"] = revoked
        ? { reason: "grant_revoked", phase: "authorization", details: null }
        : null;
      let settings: RuntimeConfig =
        scenario === "connection-local"
          ? defaultRuntimeConfig
          : scenario === "connection-paired" || revoked
            ? {
                ...config,
                connection: {
                  mode: "remote",
                  auth: "public_key",
                  endpoint: revoked ? "100.64.0.9:50051" : "",
                },
              }
            : config;
      let profile = laboratory;
      const connections = new Map<string, RuntimeConfig>();
      let selectedProfile: string | null = null;
      function remember(config: RuntimeConfig) {
        const findKey = (saved: RuntimeConfig) =>
          JSON.stringify(
            config.connection.mode === "local" ? saved : saved.connection,
          );
        const key = findKey(config);
        const existing = [...connections].find(
          ([, saved]) => findKey(saved) === key,
        )?.[0];
        selectedProfile = existing ?? crypto.randomUUID();
        connections.set(selectedProfile, config);
      }
      if (state === "running" || revoked) remember(settings);
      const status = () => ({
        profile_id: selectedProfile ?? undefined,
        state,
        last_error: lastError,
        capabilities: { has_physical: true, has_simulation: true },
        ...(state === "running" ? { laboratory: profile } : {}),
      });
      const inspect = () => ({
        config: settings,
        status: status(),
        selected_profile_id: selectedProfile,
        connections: [...connections].map(([id, { connection }]) => ({
          id,
          connection,
          adopted: false,
          has_physical: true,
          name: profile.name,
          description: profile.description,
          icon: profile.icon ?? null,
        })),
        hub: null,
      });
      const cameras = createPreviewCameras();
      const fixture = createPreviewContext({
        async mediaOffer(input, signal) {
          return cameras.offer(input.sourceId, input.sdp, signal);
        },
        async tools(input, signal) {
          const operation = input.toolName;
          const args = input.arguments;
          switch (operation) {
            case "runtime.inspect":
              if (scenario === "loading") return untilAborted(signal);
              if (scenario === "error")
                throw new Error("预览：无法连接实验室，请检查地址并重试。");
              return encodeOpenSDLToolResult(inspect(), operation);
            case "runtime.connect":
            case "runtime.pair":
              if ("profile_id" in args && typeof args.profile_id === "string") {
                const saved = connections.get(args.profile_id);
                if (!saved) throw new Error("Unknown laboratory connection");
                selectedProfile = args.profile_id;
                settings = saved;
              } else {
                settings = args as unknown as RuntimeConfig;
                remember(settings);
              }
              state = "running";
              lastError = null;
              return encodeOpenSDLToolResult(inspect(), operation);
            case "runtime.status":
              return encodeOpenSDLToolResult(status(), operation);
            case "laboratory.profile.read":
              return encodeOpenSDLToolResult(profile, operation);
            case "laboratory.profile.update": {
              const patch = args as unknown as Pick<
                LaboratoryProfile,
                "name" | "description" | "icon" | "revision"
              >;
              profile = {
                name: patch.name.trim(),
                description: patch.description,
                ...(patch.icon ? { icon: patch.icon } : {}),
                revision: crypto.randomUUID(),
                writable: true,
                members: profile.members,
              };
              return encodeOpenSDLToolResult(profile, operation);
            }
            case "runtime.stop":
              state = "stopped";
              lastError = null;
              return encodeOpenSDLToolResult(status(), operation);
            case "devices.list":
              if (scenario === "inventory-loading") return untilAborted(signal);
              const inventory =
                scenario === "empty" ? { devices: [], cameras: [] } : devices;
              return encodeOpenSDLToolResult(
                { ...inventory, profile_id: selectedProfile ?? undefined },
                operation,
              );
            case "simulation.scenes.list":
              return encodeOpenSDLToolResult(
                {
                  active_scene_id: "scene-default",
                  running_scene_id: null,
                  simulation_state: "stopped",
                  scenes: [
                    {
                      id: "scene-default",
                      name: profile.name,
                      description: profile.description,
                      room: "builtin:studio-516",
                      instrument_count: 0,
                      revision: 1,
                      created_at_unix: 0,
                      updated_at_unix: 0,
                    },
                  ],
                },
                operation,
              );
            default:
              throw new Error("场景预览未连接真实设备，此操作没有模拟数据。");
          }
        },
      });
      registerResources(fixture.context);
      setHubOrigin(
        fixture.context.environment.hubOrigin ?? "",
        fixture.context.signal,
      );
      configureAssets(
        (path, signal) => fixture.context.files.read(path, { signal }),
        fixture.context.signal,
      );
      bindDeviceModelThumbnailLifetime(fixture.context.signal);
      setContext(fixture.context);
      return () => {
        cameras.dispose();
        void fixture.dispose();
      };
    }, []);
    return context ? (
      <div className="opensdl-preview osdl:h-full">
        <Presentation context={context}>
          <LaboratoryView />
        </Presentation>
      </div>
    ) : null;
  };
}

export default {
  title: "OpenSDL",
  scenarios: [
    {
      id: "devices",
      title: "已连接 · 设备列表、设备总览与实验室设置",
      Component: story("devices"),
    },
    {
      id: "connection",
      title: "账号登录 · 添加成员与连接",
      Component: story("connection"),
    },
    {
      id: "connection-paired",
      title: "配对电脑 · 邀请流程",
      Component: story("connection-paired"),
    },
    {
      id: "connection-paired-revoked",
      title: "配对电脑 · 授权已撤销",
      Component: story("connection-paired-revoked"),
    },
    {
      id: "connection-local",
      title: "本机连接 · 启动流程",
      Component: story("connection-local"),
    },
    { id: "loading", title: "读取连接状态", Component: story("loading") },
    {
      id: "inventory-loading",
      title: "已连接 · 加载实验室设备",
      Component: story("inventory-loading"),
    },
    { id: "error", title: "连接失败", Component: story("error") },
    { id: "empty", title: "空设备列表", Component: story("empty") },
  ],
} satisfies PluginUIPreviewDefinition;
