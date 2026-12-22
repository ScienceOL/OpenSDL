// This standalone scene document has no host stylesheet. It owns its base and
// theme tokens; shared-page plugin CSS must never inject these into Liyan.
const sceneBase = `
:root { color-scheme: light; --background: #fff; --foreground: #1c1917; --muted-foreground: #78716c;
  --ui-text-2xs: .6875rem; --ui-leading-2xs: 1rem; --ui-text-xs: .75rem; --ui-leading-xs: 1rem;
  --ui-text-sm: .8125rem; --ui-leading-sm: 1.125rem; --ui-text-base: .875rem; --ui-leading-base: 1.25rem;
}
:root.dark { color-scheme: dark; --background: #0a0a0a; --foreground: #f5f5f4; --muted-foreground: #a8a29e; }
* { box-sizing: border-box; }
html,body,#root { width:100%; height:100%; margin:0; overflow:hidden; }
body { font-family: system-ui, sans-serif; font-size: var(--ui-text-base); line-height: var(--ui-leading-base); }
button { font: inherit; }
`;

/** Preserve JavaScript operators while preventing an authored string from closing the HTML script element. */
export function sceneDocument(
  script: string,
  css: string,
  frameId: string,
): string {
  const safeScript = script.replace(/<\/script/gi, "<\\/script");
  const identity = JSON.stringify(frameId).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${sceneBase}${css}</style></head><body><div id="root" class="opensdl-plugin"></div><script>window.__frameId=${identity};${safeScript}</script></body></html>`;
}
