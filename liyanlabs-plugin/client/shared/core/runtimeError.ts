import { pluginClientFailure } from "@liyanlabs/plugin-sdk";

export function translateRuntimeFailure(
  error: unknown,
  fallbackKey: string,
  translate: (key: string, options?: Record<string, unknown>) => string,
): string {
  return translate(
    `app.devicesPanel.labServer.errors.${pluginClientFailure("runtime", error).message}`,
    {
      defaultValue: translate(fallbackKey),
    },
  );
}
