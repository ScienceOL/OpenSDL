import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientModuleUserProfile } from "@liyanlabs/plugin-sdk";
import { createTestClientModuleHarness } from "../__fixtures__/clientModuleContextFixture";
import { OpenSDLProvider } from "../runtime";
import { useUserProfiles } from "./useUserProfiles";

describe("useUserProfiles", () => {
  let root: Root | undefined;

  afterEach(async () => {
    if (root) {
      const activeRoot = root;
      root = undefined;
      await act(async () => {
        activeRoot.unmount();
      });
    }
  });

  it("batches, deduplicates, and caches context.users.lookup calls", async () => {
    const lookup = vi.fn(
      async (
        userIds: string[],
      ): Promise<Record<string, ClientModuleUserProfile>> => {
        const profiles: Record<string, ClientModuleUserProfile> = {};
        for (const userId of userIds) {
          profiles[userId] = {
            displayName: `User ${userId}`,
            avatarUrl: `https://example.test/${userId}.png`,
          };
        }
        return profiles;
      },
    );
    const harness = createTestClientModuleHarness({
      installationId: "11111111-1111-4111-8111-111111111111",
      users: { lookup },
    });

    let latest: Readonly<Record<string, ClientModuleUserProfile>> = {};
    function Probe({ userIds }: { readonly userIds: readonly (string | null | undefined)[] }) {
      latest = useUserProfiles(userIds);
      return null;
    }

    const container = document.createElement("div");
    root = createRoot(container);
    try {
      await act(async () => {
        root!.render(
          <OpenSDLProvider context={harness.context}>
            <Probe userIds={["user-b", " user-a ", "user-b", "", null, undefined]} />
          </OpenSDLProvider>,
        );
      });

      expect(lookup).toHaveBeenCalledTimes(1);
      expect(lookup.mock.calls[0][0]).toEqual(["user-a", "user-b"]);
      expect(latest).toEqual({
        "user-a": {
          displayName: "User user-a",
          avatarUrl: "https://example.test/user-a.png",
        },
        "user-b": {
          displayName: "User user-b",
          avatarUrl: "https://example.test/user-b.png",
        },
      });

      await act(async () => {
        root!.render(
          <OpenSDLProvider context={harness.context}>
            <Probe userIds={["user-a", "user-c"]} />
          </OpenSDLProvider>,
        );
      });

      expect(lookup).toHaveBeenCalledTimes(2);
      expect(lookup.mock.calls[1][0]).toEqual(["user-c"]);
      expect(latest["user-a"]?.displayName).toBe("User user-a");
      expect(latest["user-c"]?.displayName).toBe("User user-c");
    } finally {
      await harness.owner.dispose();
    }
  });
});
