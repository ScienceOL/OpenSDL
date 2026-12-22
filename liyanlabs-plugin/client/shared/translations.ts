import type { SavedConnection } from "./hooks/useRuntimeSettings";
import type { LaboratoryTranslate } from "./core/laboratoryDevices";

const titles = {
  en: {
    workflow: "Experiment workflow",
    laboratory: "Device Center",
  },
  zh: {
    workflow: "实验流程",
    laboratory: "实验室中台",
  },
  ja: {
    workflow: "実験ワークフロー",
    laboratory: "デバイスセンター",
  },
};

export function laboratoryTitle(
  name: string | undefined,
  t: LaboratoryTranslate,
) {
  if (!name) return t("app.devicesPanel.profile.untitled");
  if (/(?:实验室|實驗室|実験室|研究室|ラボ|\b(?:lab|laboratory))$/iu.test(name))
    return name;
  return t("app.devicesPanel.profile.named", { name });
}
export function viewTitle(kind: "laboratory" | "workflow", locale: string) {
  const language = locale.split("-")[0];
  return titles[language === "zh" ? "zh" : language === "ja" ? "ja" : "en"][
    kind
  ];
}

export function savedConnectionOptions(
  profiles: SavedConnection[],
  t: LaboratoryTranslate,
) {
  const localCount = profiles.filter(
    ({ connection }) => connection.mode === "local",
  ).length;
  let localNumber = 0;
  return profiles.map(({ id: value, connection }) => {
    const lab = "app.devicesPanel.labServer";
    if (connection.mode === "local")
      return {
        value,
        label:
          localCount > 1
            ? t("connections.localLabel", { number: ++localNumber })
            : t(`${lab}.localMode`),
      };
    return {
      value,
      label: t("connections.remoteLabel", {
        mode: t(
          connection.auth === "account"
            ? `${lab}.accountMode`
            : `${lab}.pairedMode`,
        ),
        endpoint: connection.endpoint,
      }),
    };
  });
}
