export interface BuiltClientFile {
  path: string;
  sha256: string;
  size: number;
  mediaType: string;
}
export const modelImports: Readonly<
  Record<"@opensdl/instrument-model" | "@opensdl/instrument-model/contract", string>
>;
export function bundleClientEntry(
  entry: string,
  inject: string[],
  platform: "web" | "native",
): Promise<{ code: string; imports: string[] }>;
export interface BuiltClientModule {
  id: string;
  platform: "web" | "native";
  entry: string;
  files: BuiltClientFile[];
  inject: string[];
}
export function buildClientModules(options?: {
  outputDirectory?: string;
  write?: boolean;
}): Promise<{
  metadata: { schema: string; modules: BuiltClientModule[] };
  artifacts: Array<{ platform: string; source: string }>;
}>;
