export const connectionModes = [
  { value: "account", label: "accountMode", tabLabel: "accountTab" },
  { value: "public_key", label: "pairedMode", tabLabel: "pairedTab" },
  { value: "local", label: "localMode", tabLabel: "localMode" },
] as const;

export type ConnectionMode = (typeof connectionModes)[number]["value"];

export const connectionGuideKey = "app.devicesPanel.labServer.connectionGuide";

export const pairInvitationCommand = "lab auth invite --instance laboratory";

export const accountGrantCommand =
  "lab --instance laboratory auth account grant MEMBER_ACCOUNT_ID --role viewer";

export const accountMemberCommands = [
  "lab --instance laboratory auth account list",
  "lab --instance laboratory auth account revoke MEMBER_ACCOUNT_ID",
] as const;

export function accountLoginCommand(backendUrl: string) {
  return `lab --instance laboratory login --server ${new URL(backendUrl).origin}`;
}

export type ConnectionGuideStep =
  | "request"
  | "approve"
  | "grant"
  | "members"
  | "memberId"
  | "connect"
  | "pair"
  | "confirm"
  | "start";

type GuideStep = {
  id: ConnectionGuideStep;
  commands?: (backendUrl: string) => readonly string[];
  expires?: true;
};

type GuideSection = {
  side?: "host" | "client";
  steps: readonly GuideStep[];
};

export const connectionGuides: Record<
  ConnectionMode,
  {
    key: "account" | "paired" | "local";
    initialStep: ConnectionGuideStep;
    sections: readonly GuideSection[];
  }
> = {
  account: {
    key: "account",
    initialStep: "request",
    sections: [
      { side: "client", steps: [{ id: "connect" }, { id: "memberId" }] },
      {
        side: "host",
        steps: [
          {
            id: "request",
            commands: (url) => [accountLoginCommand(url)],
            expires: true,
          },
          { id: "approve" },
          {
            id: "grant",
            commands: () => [accountGrantCommand],
          },
          {
            id: "members",
            commands: () => accountMemberCommands,
          },
        ],
      },
    ],
  },
  public_key: {
    key: "paired",
    initialStep: "request",
    sections: [
      {
        side: "host",
        steps: [
          {
            id: "request",
            commands: () => [pairInvitationCommand],
            expires: true,
          },
        ],
      },
      { side: "client", steps: [{ id: "pair" }, { id: "confirm" }] },
    ],
  },
  local: {
    key: "local",
    initialStep: "start",
    sections: [{ steps: [{ id: "start" }, { id: "connect" }] }],
  },
};
