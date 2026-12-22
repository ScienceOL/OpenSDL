import { type ReactNode, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { createInstance } from "i18next";
import { useTranslation as useHostTranslation } from "@liyanlabs/plugin-ui";
import en from "./locales/en.json";
import zh from "./locales/zh.json";
import ja from "./locales/ja.json";
import { ViewActiveProvider } from "./core/viewActive";
import { OpenSDLProvider, type OpenSDLContext } from "./runtime";

export function Presentation({
  context,
  visible = true,
  active = true,
  children,
}: {
  context: OpenSDLContext;
  visible?: boolean;
  active?: boolean;
  children: ReactNode;
}) {
  const { i18n: host } = useHostTranslation();
  const [client] = useState(() => new QueryClient());
  const [i18n] = useState(() => {
    const instance = createInstance();
    void instance.init({
      lng: host.resolvedLanguage ?? "en",
      fallbackLng: "en",
      resources: {
        en: { translation: en },
        zh: { translation: zh },
        ja: { translation: ja },
      },
      initImmediate: false,
      interpolation: { escapeValue: false },
    });
    return instance;
  });
  useEffect(() => {
    void i18n.changeLanguage(host.resolvedLanguage ?? "en");
  }, [i18n, host.resolvedLanguage]);
  useEffect(
    () => () => {
      client.clear();
    },
    [client],
  );
  return (
    <ViewActiveProvider visible={visible} active={active}>
      <OpenSDLProvider context={context}>
        <QueryClientProvider client={client}>
          <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
        </QueryClientProvider>
      </OpenSDLProvider>
    </ViewActiveProvider>
  );
}
