export function files(root: string): Promise<string[]>;
export function buildClientStyles(options?: {
  toolRoot?: string;
  scope?: string;
}): Promise<string>;
