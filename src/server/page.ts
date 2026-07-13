export const styles = String.raw`
:root { color-scheme: light; font-family: system-ui, sans-serif; background:#f2ead7; color:#29251d; }
* { box-sizing:border-box; }
body { margin:0; }
header { position:sticky; top:0; z-index:5; display:flex; gap:1rem; align-items:center; padding:.8rem 1rem; background:#29251d; color:#fffaf0; }
header h1 { font-size:1.15rem; margin:0; flex:1; }
main { max-width:1200px; margin:auto; padding:1rem; display:grid; gap:1rem; }
.grid { display:grid; gap:1rem; grid-template-columns:repeat(auto-fit,minmax(290px,1fr)); }
.card { background:#fffaf0; border:1px solid #b8aa8d; border-radius:10px; padding:1rem; box-shadow:0 2px 8px #3d342319; }
h2,h3 { margin:.1rem 0 .8rem; }
button,select,input { font:inherit; padding:.55rem .65rem; border:1px solid #8d8068; border-radius:6px; background:white; }
button { cursor:pointer; background:#334c3b; color:white; border-color:#334c3b; }
button.secondary { background:#6e624d; }
button.danger { background:#8c2f26; }
button:disabled { opacity:.45; cursor:not-allowed; }
.actions,.row { display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; margin:.5rem 0; }
label { display:grid; gap:.25rem; font-size:.9rem; }
.status { padding:.2rem .5rem; border-radius:1rem; background:#d8cfb9; font-size:.8rem; }
.error { color:#8c2f26; font-weight:700; min-height:1.4rem; }
.muted { color:#6e624d; }
svg.map { width:100%; min-height:430px; background:#f7f0dc; border:1px solid #8d8068; border-radius:8px; touch-action:manipulation; }
.road { stroke:#514b3f; stroke-width:2.2; }
.route { stroke:#d18c18; stroke-width:3; stroke-dasharray:5 4; fill:none; opacity:.8; }
.node { fill:#f7f0dc; stroke:#514b3f; stroke-width:1.5; cursor:pointer; }
.node.selected { fill:#d18c18; stroke-width:3; }
.station { stroke:#fff; stroke-width:2; }
.camp { fill:#8c2f26; stroke:#fff; stroke-width:2; }
.bandit { fill:#191919; }
.unit { stroke:#fffaf0; stroke-width:1.4; }
.unit-scout { stroke-dasharray:1 1; }
.report { border-left:5px solid #6e624d; padding:.75rem; margin:.75rem 0; background:#f7f0dc; white-space:pre-line; }
.report.new { border-color:#c26c18; }
.report h3 { font-size:1rem; }
table { width:100%; border-collapse:collapse; font-size:.9rem; }
th,td { text-align:left; border-bottom:1px solid #d8cfb9; padding:.4rem; }
code { background:#e8dfca; padding:.1rem .3rem; border-radius:3px; }
@media (max-width:600px) { main { padding:.6rem; } .card { padding:.75rem; } svg.map { min-height:360px; } }
`;

export function page(title: string, script: string, context: Record<string, string> = {}): string {
  const serialized = JSON.stringify(context).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${styles}</style></head><body><div id="app"></div><script>globalThis.RECON_CONTEXT=${serialized}</script><script type="module" src="${script}"></script></body></html>`;
}
