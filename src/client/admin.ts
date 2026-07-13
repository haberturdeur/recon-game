import { api, mapSvg, missionTypeCs, phaseCs, storyTime, type AdminPayload } from "./shared.js";
import { createRequestId } from "./request-id.js";

const app = document.querySelector<HTMLDivElement>("#app")!;
let error = "";

async function action(name: string) {
  try {
    error = "";
    await api("/api/admin/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: name, requestId: createRequestId() }) });
    await refresh();
  } catch (caught) { error = (caught as Error).message; renderLast(); }
}

let last: AdminPayload | undefined;
function renderLast() { if (last) render(last); }

function render(payload: AdminPayload) {
  last = payload;
  const state = payload.state;
  app.innerHTML = `<header><h1>Správa průzkumné hry</h1><span class="status">${phaseCs(state.phase)}</span><strong>${storyTime(state.simMinute)}</strong></header>
  <main><div class="error">${error}</div>
  <section class="card"><div class="actions">
    <button data-action="start" ${state.phase !== "draft" ? "disabled" : ""}>Spustit hru</button>
    <button data-action="pause" ${state.phase !== "running" ? "disabled" : ""}>Pozastavit</button>
    <button data-action="resume" ${state.phase !== "paused" ? "disabled" : ""}>Pokračovat</button>
    <button class="danger" data-action="end" ${!["running","paused"].includes(state.phase) ? "disabled" : ""}>Ukončit</button>
    <button data-action="reveal" ${state.phase !== "ended" ? "disabled" : ""}>Odhalit výsledky</button>
  </div></section>
  <section class="card"><h2>Vševědoucí mapa</h2>${mapSvg({ map:state.map, stations:state.stations, routes:state.missions.filter(m=>m.status==="active").map(m=>m.routeNodeIds), adminState:state })}</section>
  <div class="grid"><section class="card"><h2>Týmy</h2>${state.teams.map(team=>`<p><span style="color:${team.color}">●</span> <a href="/game/${team.id}">${team.displayName}</a> — ${state.units.filter(u=>u.teamId===team.id&&u.status==="available").length} volných jednotek</p>`).join("")}</section>
  <section class="card"><h2>Pořadí objevů</h2>${payload.standings.length ? `<ol>${payload.standings.map(item=>`<li>${item.rank}. ${item.teamId} — ${storyTime(item.encounteredAtMinute)}</li>`).join("")}</ol>` : `<p class="muted">Tábor zatím nikdo nenalezl.</p>`}</section></div>
  <section class="card"><h2>Aktivní výpravy</h2><table><thead><tr><th>Tým</th><th>Typ</th><th>Návrat</th><th>Cena</th></tr></thead><tbody>${state.missions.filter(m=>m.status==="active").map(m=>`<tr><td>${m.teamId}</td><td>${missionTypeCs(m.type)}</td><td>${storyTime(m.endsAtMinute)}</td><td>${m.travelCost}</td></tr>`).join("")}</tbody></table></section>
  </main>`;
  document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => button.addEventListener("click", () => void action(button.dataset.action!)));
}

async function refresh() {
  try { render(await api<AdminPayload>("/api/admin/state")); } catch (caught) { error = (caught as Error).message; renderLast(); }
}
void refresh();
setInterval(() => void refresh(), 2_000);
