export const styles = String.raw`
:root { --layout-space:.75rem; color-scheme: light; font-family: system-ui, sans-serif; background:#f2ead7; color:#29251d; }
* { box-sizing:border-box; }
body { margin:0; }
header { position:sticky; top:0; z-index:5; display:flex; gap:var(--layout-space); align-items:center; padding:var(--layout-space); background:#29251d; color:#fffaf0; }
header h1 { font-size:1.15rem; margin:0; flex:1; }
main { max-width:1200px; margin:auto; padding:var(--layout-space); display:grid; gap:var(--layout-space); }
.grid { display:grid; gap:var(--layout-space); grid-template-columns:repeat(auto-fit,minmax(290px,1fr)); }
.card { background:#fffaf0; border:1px solid #b8aa8d; border-radius:10px; padding:var(--layout-space); box-shadow:0 2px 8px #3d342319; }
.team-order-card { display:flex; flex-direction:column; gap:var(--layout-space); align-items:stretch; }
.team-order-card h2,.team-order-card p,.team-order-card .actions { margin:0; }
h2,h3 { margin:0 0 var(--layout-space); }
button,select,input { font:inherit; padding:.55rem .65rem; border:1px solid #8d8068; border-radius:6px; background:white; }
button { cursor:pointer; background:#334c3b; color:white; border-color:#334c3b; }
.button-link { display:inline-block; padding:.55rem .65rem; border:1px solid #334c3b; border-radius:6px; background:#334c3b; color:white; text-decoration:none; }
button.secondary { background:#6e624d; }
button.danger { background:#8c2f26; }
button:disabled { opacity:.45; cursor:not-allowed; }
.seed-row { display:flex; gap:var(--layout-space); align-items:end; margin:var(--layout-space) 0; }
.seed-row label { flex:1; }
.map-generator-grid { display:grid; gap:var(--layout-space); grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); margin:var(--layout-space) 0; }
.range-control { display:grid; grid-template-columns:1fr 5.2rem; gap:.6rem; align-items:center; }
.range-control input { width:100%; padding:0; }
.range-control output { text-align:right; font-variant-numeric:tabular-nums; }
details { border-top:1px solid #d8cfb9; border-bottom:1px solid #d8cfb9; padding:var(--layout-space) 0; }
summary { cursor:pointer; font-weight:650; }
.map-preview svg.map { min-height:520px; }
.detection-inspector { display:flex; flex-wrap:wrap; gap:var(--layout-space); align-items:end; margin:var(--layout-space) 0; }
.detection-inspector label { min-width:190px; }
.detection-inspector .muted { padding-bottom:.55rem; }
.compact { margin:0 0 var(--layout-space); font-size:.85rem; }
.speed-control-grid { display:grid; gap:var(--layout-space); grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); margin:var(--layout-space) 0; }
.metrics { display:grid; grid-template-columns:repeat(auto-fit,minmax(105px,1fr)); gap:.5rem; margin:.75rem 0; }
.match-manager { display:grid; grid-template-columns:minmax(0,1fr) minmax(12rem,2fr) auto; gap:.5rem; align-items:end; margin-top:.65rem; }
.match-manager > span:first-child { align-self:center; overflow-wrap:anywhere; }
.match-manager > span:first-child small { display:block; margin-top:.2rem; font-size:.75rem; }
.match-manager label { margin:0; }
.metrics>div { display:flex; flex-direction:column; gap:.2rem; padding:.65rem; border:1px solid #b8aa8d; border-radius:8px; background:#fffaf0; }
.metrics small { color:#665d4d; }
.metrics strong { font-size:1.3rem; }
.speed-control-grid label { grid-template-columns:1fr; }
.duration-warning td:nth-child(4) { color:#8c2f26; font-weight:700; }
.simulation-controls { display:grid; gap:var(--layout-space); grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); margin:var(--layout-space) 0; }
#simulation-results { overflow:visible; }
#simulation-results table.simulation-matrix { width:100%; table-layout:fixed; }
.simulation-matrix th,.simulation-matrix td { text-align:center; vertical-align:middle; }
.simulation-matrix th:first-child { width:31%; text-align:left; }
.simulation-result { position:relative; display:block; border:1px solid #b8aa8d; border-radius:6px; padding:.65rem .45rem; background:#f7f0dc; font-variant-numeric:tabular-nums; cursor:help; }
.simulation-result.solved { background:#dce8d8; border-color:#87a17f; }
.simulation-result.partial { background:#f5e7bd; border-color:#c7a65a; }
.simulation-result.unsolved { color:#8c2f26; background:#f1d8d2; border-color:#c28b81; }
.simulation-result:hover,.simulation-result:focus { outline:2px solid #d18c18; outline-offset:2px; z-index:4; }
.simulation-result:hover::after,.simulation-result:focus::after { content:attr(data-tooltip); position:absolute; z-index:10; top:calc(100% + .45rem); left:50%; transform:translateX(-50%); width:max-content; max-width:310px; padding:.65rem .75rem; border:1px solid #8d8068; border-radius:6px; background:#29251d; color:#fffaf0; box-shadow:0 4px 14px #29251d55; text-align:left; white-space:pre-line; font-size:.82rem; line-height:1.35; font-weight:400; }
.simulation-matrix td:last-child .simulation-result:hover::after,.simulation-matrix td:last-child .simulation-result:focus::after { right:0; left:auto; transform:none; }
.strategy-description { cursor:help; text-decoration:underline dotted; text-underline-offset:.2em; }
.strategy-description:focus { outline:2px solid #d18c18; outline-offset:2px; }
.actions,.row { display:flex; flex-wrap:wrap; gap:var(--layout-space); align-items:center; margin:var(--layout-space) 0; }
label { display:grid; gap:.25rem; font-size:.9rem; }
.status { padding:.2rem .5rem; border-radius:1rem; background:#d8cfb9; font-size:.8rem; }
.depo-device-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr)); gap:.7rem; }
.depo-device { display:grid; grid-template-columns:1fr auto; gap:.35rem .6rem; align-items:center; padding:.75rem; border:1px solid #b8aa8d; border-radius:8px; background:#f7f0dc; }
.depo-device small { grid-column:1/-1; color:#6e624d; overflow-wrap:anywhere; }
.depo-team-select { grid-column:1/-1; }
.depo-box-card { grid-template-columns:1fr; gap:.7rem; padding:1rem; background:#fffaf0; box-shadow:0 2px 8px #3d342319; }
.depo-box-heading { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.3rem .6rem; align-items:center; }
.depo-box-heading strong { overflow-wrap:anywhere; }
.depo-box-heading small { grid-column:1/-1; }
.depo-adjustments { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.55rem; }
.depo-resource-tile { min-width:0; padding:.7rem; border:1px solid #d8cfb9; border-radius:8px; background:#f7f0dc; }
.depo-resource-tile > span { color:#6e624d; font-size:.78rem; }
.depo-resource-tile output { font-size:1.7rem; font-weight:750; line-height:1; }
.depo-resource-tile small { margin-top:.25rem; font-size:.7rem; }
.depo-resource-tile input { width:100%; min-width:0; padding:.4rem; }
.depo-box-activity { min-height:1.2em; }
.depo-box-actions { display:flex; flex-wrap:wrap; gap:.5rem; }
.depo-box-actions button { padding:.45rem .65rem; }
.mux-log { max-height:18rem; overflow:auto; margin:0; padding:.75rem; border-radius:7px; background:#29251d; color:#fffaf0; white-space:pre-wrap; overflow-wrap:anywhere; }
.error { color:#8c2f26; font-weight:700; min-height:1.4rem; }
.muted { color:#6e624d; }
[hidden] { display:none !important; }
.admin-shell { position:fixed; inset:0; overflow:hidden; background:#f7f0dc; }
.admin-map { position:absolute; inset:0; }
.admin-map svg.map { display:block; width:100%; height:100%; min-height:0; border:0; border-radius:0; }
.admin-topbar { position:absolute; z-index:20; top:.75rem; left:.75rem; right:.75rem; width:max-content; max-width:calc(100vw - 1.5rem); border-radius:9px; box-shadow:0 3px 14px #29251d55; }
.admin-topbar h1 { min-width:13rem; }
.panel-toggle { min-width:2.6rem; padding:.45rem .65rem; font-size:1.15rem; line-height:1; }
.admin-setup-toggle { position:absolute; z-index:20; top:.75rem; right:.75rem; box-shadow:0 3px 14px #29251d55; }
.admin-sidebar { position:absolute; z-index:15; top:4.8rem; max-height:calc(100vh - 5.55rem); overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; }
.admin-play-sidebar { left:.75rem; width:min(420px,calc(100vw - 1.5rem)); padding:0 .35rem .75rem 0; }
.admin-setup-sidebar { right:.75rem; width:min(520px,calc(100vw - 1.5rem)); padding:0 0 .75rem .35rem; }
.admin-panel { border:1px solid #b8aa8d; border-radius:9px; padding:0; margin:0 0 .55rem; background:#fffaf0f5; box-shadow:0 3px 14px #29251d38; }
.admin-panel > summary { padding:.8rem 1rem; list-style-position:inside; }
.admin-panel[open] > summary { border-bottom:1px solid #d8cfb9; }
.admin-panel-content { padding:.85rem 1rem 1rem; }
.admin-panel-content h3 { margin-top:1rem; }
.admin-panel-content h3:first-child { margin-top:0; }
.admin-panel .map-generator-grid,.admin-panel .speed-control-grid,.admin-panel .simulation-controls { grid-template-columns:1fr; }
.admin-panel .detection-inspector { align-items:stretch; }
.admin-panel .detection-inspector label { flex:1; }
.admin-panel #speed-estimates,.admin-panel #simulation-results,.table-scroll { overflow-x:auto; }
.admin-error { position:absolute; z-index:30; top:4.9rem; right:.75rem; max-width:min(36rem,calc(100vw - 1.5rem)); min-height:0; padding:.5rem .7rem; border-radius:7px; background:#fffaf0eF; box-shadow:0 2px 8px #29251d38; }
.admin-error:empty { display:none; }
.admin-attribution { position:absolute; z-index:10; right:.5rem; bottom:.35rem; max-width:60vw; padding:.2rem .35rem; border-radius:4px; background:#fffaf0d9; text-align:right; font-size:.72rem; }
.print-map-atlas { display:none; }
.print-price-card { display:none; }
.print-detection-legend { display:none; }
svg.map { width:100%; min-height:430px; background:#f7f0dc; border:1px solid #8d8068; border-radius:8px; touch-action:none; }
.road { stroke:#514b3f; stroke-width:2.2; }
.map-feature { vector-effect:non-scaling-stroke; }
.map-water { fill:#b9dbe5; stroke:#78aebf; stroke-width:.7; }
.map-forest { fill:#d7dfbd; stroke:#a8b483; stroke-width:.45; }
.map-mountain { fill:#c9c0b2; stroke:#918678; stroke-width:.65; }
.map-settlement { fill:#ddd5c7; stroke:#c4b9a5; stroke-width:.35; }
.map-river { fill:none; stroke:#78aebf; stroke-width:1; }
.map-road { fill:none; stroke:#81796b; stroke-width:.9; stroke-linejoin:round; stroke-linecap:round; }
.map-grid { stroke:#4f4637; stroke-width:.35; opacity:.38; vector-effect:non-scaling-stroke; }
.map-grid-label { fill:#4f4637; opacity:.65; pointer-events:none; user-select:none; }
.route { stroke:#d18c18; stroke-width:3; stroke-dasharray:5 4; fill:none; opacity:.78; vector-effect:non-scaling-stroke; transition:opacity .12s,stroke-width .12s; }
.route.highlighted { stroke-width:6; stroke-dasharray:none; opacity:1; filter:drop-shadow(0 0 2px #fffaf0); }
[data-map-marker] { transform-box:fill-box; transform-origin:center; transform:scale(var(--map-marker-scale,1)); }
.node { fill:#f7f0dc; stroke:#514b3f; stroke-width:1.5; cursor:pointer; vector-effect:non-scaling-stroke; }
.node.selected { fill:#d18c18; stroke-width:3; }
.station { stroke:#fffaf0; stroke-width:2.4; paint-order:stroke; vector-effect:non-scaling-stroke; }
.station[data-station-kind="outpost"] { stroke-dasharray:2 1; }
.bait { stroke:#fffaf0; stroke-width:2; paint-order:stroke; vector-effect:non-scaling-stroke; }
.detection-range { pointer-events:none; }
.detection-boundary { pointer-events:none; stroke-width:1.1; stroke-dasharray:3 2; vector-effect:non-scaling-stroke; }
.camp { fill:#8c2f26; stroke:#fffaf0; stroke-width:2.6; paint-order:stroke; vector-effect:non-scaling-stroke; }
.bandit { fill:#191919; stroke:#fffaf0; stroke-width:1; paint-order:stroke; vector-effect:non-scaling-stroke; }
.unit { stroke:#fffaf0; stroke-width:2; paint-order:stroke; vector-effect:non-scaling-stroke; }
.unit-scout { stroke-dasharray:1 1; }
.report { border-left:5px solid #6e624d; padding:var(--layout-space); margin:var(--layout-space) 0; background:#f7f0dc; white-space:pre-line; }
.report.new { border-color:#c26c18; }
.report h3 { font-size:1rem; }
table { width:100%; border-collapse:collapse; font-size:.9rem; }
th,td { text-align:left; border-bottom:1px solid #d8cfb9; padding:.4rem; }
.mission-route-list { display:grid; gap:.4rem; }
.mission-route-item { display:grid; grid-template-columns:auto .7rem minmax(0,1fr); gap:.45rem; align-items:center; padding:.45rem; border:1px solid #d8cfb9; border-radius:6px; background:#fffaf0; cursor:help; }
.mission-route-item:hover,.mission-route-item:focus-within { border-color:#8d8068; outline:2px solid #d18c18; outline-offset:1px; }
.mission-route-item input { margin:0; padding:0; }
.mission-route-swatch { width:.7rem; height:2.2rem; border-radius:.25rem; }
.mission-route-body { display:grid; min-width:0; gap:.15rem; }
.mission-route-name,.mission-route-times { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mission-route-times { color:#6e624d; font-size:.72rem; font-variant-numeric:tabular-nums; }
.mission-route-progress { width:100%; height:.35rem; accent-color:#6e624d; }
.bandit-recovery-list { display:grid; gap:.4rem; }
.bandit-recovery-item { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.55rem; align-items:center; padding:.5rem; border:1px solid #d8cfb9; border-radius:6px; background:#fffaf0; }
.bandit-recovery-body { display:grid; min-width:0; gap:.15rem; }
.bandit-recovery-name,.bandit-recovery-time { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.bandit-recovery-time { color:#6e624d; font-size:.72rem; font-variant-numeric:tabular-nums; }
.bandit-recovery-actions { display:flex; gap:.3rem; }
.bandit-recovery-actions button { padding:.35rem .45rem; font-size:.76rem; }
code { background:#e8dfca; padding:.1rem .3rem; border-radius:3px; }
@media (max-width:600px) {
  .match-manager { grid-template-columns:1fr; }
  svg.map { min-height:360px; }
  .admin-topbar { top:var(--layout-space); left:var(--layout-space); right:var(--layout-space); max-width:calc(100vw - 1.5rem); padding:var(--layout-space); gap:var(--layout-space); }
  .admin-topbar h1 { display:none; }
  .admin-setup-toggle { top:var(--layout-space); right:var(--layout-space); }
  .admin-play-sidebar,.admin-setup-sidebar { top:4.8rem; left:var(--layout-space); right:auto; width:calc(100vw - 1.5rem); max-height:calc(100vh - 5.55rem); padding:0; }
  .admin-panel-content { padding:var(--layout-space); }
  .admin-error { top:4.9rem; right:var(--layout-space); max-width:calc(100vw - 1.5rem); }
  .admin-attribution { max-width:85vw; }
}
@media print {
  @page { size:A4 landscape; margin:5mm; }
  @page map-single { size:A4 landscape; margin:5mm; }
  @page map-tile { size:A4 portrait; margin:5mm; }
  :root,body { background:white; }
  body { print-color-adjust:exact; -webkit-print-color-adjust:exact; }
  .admin-shell { page:map-single; position:fixed; inset:0; width:287mm; height:200mm; overflow:hidden; background:white; }
  .admin-topbar,.admin-setup-toggle,.admin-sidebar,.admin-error { display:none !important; }
  .admin-map { position:absolute; inset:0 0 30mm 0; width:auto; }
  .admin-map svg.map { display:block; width:100%; height:100%; min-height:0; max-height:none; border:0; border-radius:0; background:white; }
  .print-detection-legend { display:none; }
  .print-detection-legend-background { fill:#fffaf0; fill-opacity:.88; stroke:#514b3f; stroke-width:.35mm; vector-effect:non-scaling-stroke; }
  .print-detection-circle { stroke-width:.45mm; vector-effect:non-scaling-stroke; }
  .print-detection-heading,.print-detection-label { font-family:system-ui,sans-serif; paint-order:stroke; stroke:#fffaf0; stroke-width:.7mm; stroke-linejoin:round; }
  .print-detection-heading { fill:#29251d; font-weight:750; }
  .admin-attribution { position:absolute; right:2mm; bottom:1mm; display:block; max-width:none; padding:1mm; background:#fffffff0; color:#29251d; text-align:right; }
  .admin-attribution a { color:inherit; text-decoration:none; }
  .print-price-card { position:absolute; z-index:12; left:2mm; right:2mm; bottom:5mm; display:grid; grid-template-columns:minmax(0,2fr) minmax(0,1fr); gap:4mm; height:23mm; overflow:hidden; box-sizing:border-box; padding:1.5mm 2mm; border:0.35mm solid #514b3f; border-radius:2mm; background:#fffaf0; color:#29251d; font-size:7pt; line-height:1.18; box-shadow:none; }
  .print-reference-section { display:flex; min-width:0; flex-direction:column; gap:.4mm; }
  .print-price-card strong { display:block; margin:0 0 .3mm; font-size:8.5pt; }
  .print-price-card span { display:block; min-width:0; white-space:normal; overflow-wrap:anywhere; }
  .print-range-graphic { display:block; width:100%; height:15mm; overflow:hidden; }
  .print-range-graphic text { fill:#29251d; font:7px system-ui,sans-serif; }
  body[data-print-mode="tiled"] .admin-shell { display:none !important; }
  body[data-print-mode="tiled"] .print-map-atlas { display:block; }
  .print-map-sheet { page:map-tile; position:relative; width:200mm; height:287mm; overflow:hidden; break-after:page; background:white; }
  .print-map-sheet:last-child { break-after:auto; }
  .print-map-sheet svg.map { display:block; width:100%; height:245mm; min-height:0; border:0; border-radius:0; background:white; }
  .print-map-sheet .admin-attribution { max-width:60%; }
  .print-map-sheet .print-price-card { grid-template-columns:minmax(0,1.55fr) minmax(0,1fr); gap:2mm; height:34mm; font-size:6.8pt; }
  .print-map-sheet .print-range-graphic { height:24mm; }
}
`;

export function page(title: string, script: string, context: Record<string, string> = {}): string {
  const serialized = JSON.stringify(context).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${styles}</style></head><body><div id="app"></div><script>globalThis.RECON_CONTEXT=${serialized}</script><script type="module" src="${script}"></script></body></html>`;
}

function escapeHtml(value:string):string {
  return value.replace(/[&<>"']/g,character=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[character]!);
}

export function crossroadsPage(teams:Array<{id:string;displayName:string;color:string}>):string {
  const teamLinks=teams.map(team=>`<a class="card crossroads-link" href="/game/${encodeURIComponent(team.id)}"><span class="crossroads-dot" style="background:${escapeHtml(team.color)}"></span><span><strong>${escapeHtml(team.displayName)}</strong><small>Organizátor týmu</small></span></a>`).join("");
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recon Game</title><style>${styles}
.crossroads { min-height:100vh; align-content:center; max-width:920px; }
.crossroads-title { text-align:center; }
.crossroads-title h1 { margin:.2rem 0; font-size:clamp(1.8rem,6vw,3rem); }
.crossroads-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:var(--layout-space); }
.crossroads-link { display:flex; gap:.8rem; align-items:center; color:inherit; text-decoration:none; transition:transform .12s,border-color .12s; }
.crossroads-link:hover,.crossroads-link:focus-visible { transform:translateY(-2px); border-color:#334c3b; outline:3px solid #d18c18; outline-offset:2px; }
.crossroads-link strong,.crossroads-link small { display:block; }
.crossroads-link small { margin-top:.25rem; color:#6e624d; }
.crossroads-dot { width:1.15rem; height:1.15rem; flex:none; border-radius:50%; border:2px solid #fffaf0; box-shadow:0 0 0 1px #8d8068; }
.crossroads-system { border-top:2px solid #d8cfb9; padding-top:var(--layout-space); }
</style></head><body><main class="crossroads"><section class="crossroads-title"><p class="muted">Místní herní síť</p><h1>Recon Game</h1><p>Vyberte rozhraní, které chcete otevřít.</p></section><section class="crossroads-grid crossroads-system"><a class="card crossroads-link" href="/admin"><span>⚙️</span><span><strong>Správa hry</strong><small>Mapa, průběh hry a nastavení</small></span></a><a class="card crossroads-link" href="/depo-mux"><span>📦</span><span><strong>USB hub skladů</strong><small>Web Serial a endpoint <code>/api/world/depo-mux</code></small></span></a></section><section><h2>Týmy</h2><div class="crossroads-grid">${teamLinks}</div></section></main></body></html>`;
}
