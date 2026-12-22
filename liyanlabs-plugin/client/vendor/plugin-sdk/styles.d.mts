export function files(root: string): Promise<string[]>;
export function buildPluginStyles(options: {
  sourceRoot: string;
  toolRoot?: string;
  prefix: string;
  scope?: string;
}): Promise<string>;
