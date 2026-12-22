// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createTestClientModuleHarness } from "../__fixtures__/clientModuleContextFixture";
import { OpenSDLProvider, type OpenSDLContext } from "../runtime";
import { useSimulationWorld } from "./useSimulationWorld";
import type { OsdlDevice, OsdlSendCommandResult } from "../contract";
const heater: OsdlDevice = {
  device_id: "sim:heater",
  device_type: "heater",
  description: "Heater",
  online: true,
  actions: [
    {
      name: "heat",
      description: "Heat",
      params_schema: {
        type: "object",
        properties: { temperature: { type: "number", minimum: 0 } },
        required: ["temperature"],
        additionalProperties: false,
      },
    },
  ],
  last_status: {
    device_id: "sim:heater",
    timestamp: 1,
    properties: { position: [0, 0, 0], rotation: [0, 0, 0] },
  },
};
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await act(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });
});
async function mount(
  devices: OsdlDevice[] = [heater],
  offline?: Promise<void>,
) {
  const command = vi.fn(
    async (
      _operation: string,
      _args: object,
      _options?: { signal?: AbortSignal },
    ): Promise<OsdlSendCommandResult> => ({
      status: "succeeded",
      command_id: "chosen",
      device_id: "sim:heater",
    }),
  );
  const harness = createTestClientModuleHarness({
    installationId: "installation-a",
    identity: "installation-a:generation-1",
    handler: (operation, args, options) =>
      options === undefined
        ? command(operation, args)
        : command(operation, args, options),
  });
  const context: OpenSDLContext = harness.context;
  context.resources.register({
    protocol: "opensdl",
    async *open() {
      yield { ok: true as const, value: { devices } };
      if (offline) {
        await offline;
        yield { ok: false as const, error: new Error("device_offline") };
      }
    },
  });
  let current!: ReturnType<typeof useSimulationWorld>;
  function Probe() {
    current = useSimulationWorld();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(
      <OpenSDLProvider context={context}>
        <Probe />
      </OpenSDLProvider>,
    );
    await Promise.resolve();
  });
  cleanups.push(async () => {
    root.unmount();
    await harness.owner.dispose();
  });
  return {
    get world() {
      return current;
    },
    command,
    context,
  };
}
it("projects virtual devices while the shared resource also retains physical instruments", async () => {
  const test = await mount([
    heater,
    { ...heater, device_id: "physical:heater" },
  ]);
  expect(test.world.entities.map((entity) => entity.id)).toEqual([
    "sim:heater",
  ]);
  expect(test.world.devicesQuery.data?.devices).toHaveLength(2);
  expect(test.world.installationId).toBe(test.context.identity);
});
it("rejects missing selection, undeclared actions and invalid parameters without a Runner call", async () => {
  const test = await mount();
  await act(async () => {
    expect(await test.world.dispatchAction("heat", { temperature: 20 })).toBe(
      false,
    );
  });
  await act(() => test.world.selectDevice(heater.device_id));
  await act(async () => {
    expect(await test.world.dispatchAction("reset", {})).toBe(false);
    expect(await test.world.dispatchAction("heat", { temperature: -1 })).toBe(
      false,
    );
  });
  expect(test.command).not.toHaveBeenCalled();
});
it("dispatches only the declared command through the owning installation", async () => {
  const test = await mount();
  await act(() => test.world.selectDevice(heater.device_id));
  await act(async () => {
    expect(await test.world.dispatchAction("heat", { temperature: 25 })).toBe(
      true,
    );
  });
  expect(test.command).toHaveBeenCalledWith("simulation.command", {
    device_id: "sim:heater",
    action: "heat",
    params: { temperature: 25 },
  });
  expect(test.world.feedback.status).toBe("success");
});
it("selects and dispatches a declared clear through the active simulation", async () => {
  const clear = {
    name: "clear_asset",
    description: "Clear",
    params_schema: { type: "object", properties: {} },
  };
  const test = await mount([
    { ...heater, actions: [...heater.actions, clear] },
  ]);
  await act(() => test.world.selectDevice(heater.device_id));
  await act(() => test.world.selectAction(clear.name));
  expect(test.world.selectedActionName).toBe(clear.name);
  await act(async () => {
    await test.world.dispatchAction(clear, {});
  });
  expect(test.command).toHaveBeenCalledExactlyOnceWith("simulation.command", {
    device_id: heater.device_id,
    action: clear.name,
    params: {},
  });
});

it("locks same-tick double submissions and suppresses stale completion after selection changes", async () => {
  const test = await mount([heater, { ...heater, device_id: "sim:second" }]);
  let done!: (value: OsdlSendCommandResult) => void;
  test.command.mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  await act(() => test.world.selectDevice(heater.device_id));
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = test.world.dispatchAction("heat", { temperature: 25 });
    expect(await test.world.dispatchAction("heat", { temperature: 30 })).toBe(
      false,
    );
  });
  expect(test.command).toHaveBeenCalledTimes(1);
  await act(() => test.world.selectDevice("sim:second"));
  await act(async () => {
    done({
      status: "succeeded",
      command_id: "chosen",
      device_id: "sim:heater",
    });
    await pending;
  });
  expect(test.world.feedback.status).toBe("idle");
});
it("does not invoke offline instruments and preserves provider failures", async () => {
  const test = await mount([{ ...heater, online: false }]);
  await act(() => test.world.selectDevice(heater.device_id));
  await act(async () => {
    expect(await test.world.dispatchAction("heat", { temperature: 25 })).toBe(
      false,
    );
  });
  expect(test.command).not.toHaveBeenCalled();
});

it("withdraws cached online instruments and selection when the remote inventory fails", async () => {
  let disconnect!: () => void;
  const offline = new Promise<void>((resolve) => {
    disconnect = resolve;
  });
  const test = await mount([heater], offline);
  await act(() => test.world.selectDevice(heater.device_id));
  expect(test.world.selectedEntity?.online).toBe(true);
  await act(async () => {
    disconnect();
    await Promise.resolve();
  });
  expect(test.world.devicesQuery.isError).toBe(true);
  expect(test.world.available).toBe(false);
  expect(test.world.devices).toEqual([]);
  expect(test.world.selectedEntity).toBeNull();
});

it("reports accepted physical dispatch without claiming completion", async () => {
  const test = await mount();
  test.command.mockResolvedValueOnce({
    status: "accepted",
    command_id: "chosen",
    device_id: heater.device_id,
  });
  await act(() => test.world.selectDevice(heater.device_id));
  await act(async () => {
    expect(await test.world.dispatchAction("heat", { temperature: 25 })).toBe(
      true,
    );
  });
  expect(test.world.feedback.status).toBe("accepted");
});
