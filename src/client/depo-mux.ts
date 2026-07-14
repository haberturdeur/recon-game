import type { ResourceStorage, TeamConfig } from "../domain/types.js";

interface SerialPortLike {
  readable:ReadableStream<Uint8Array>|null;
  writable:WritableStream<Uint8Array>|null;
  open(options:{baudRate:number;bufferSize?:number}):Promise<void>;
  close():Promise<void>;
  getInfo():{usbVendorId?:number;usbProductId?:number};
}

interface SerialApi {
  requestPort():Promise<SerialPortLike>;
  getPorts():Promise<SerialPortLike[]>;
}

declare global { interface Navigator { serial?:SerialApi } }

type MuxMessage={messageId:string;type:"status";depoId:string;teamId:string}|{
  messageId:string;type:"deposit";depoId:string;teamId:string;requestId:string;cardUid:string;
  playerNumericId:number;resources:Partial<ResourceStorage>;
};
type MuxResponse={messageId:string;depoId?:string;ok:boolean;sequence?:number;storage?:ResourceStorage;error?:string;team?:Pick<TeamConfig,"id"|"displayName"|"color">};

const app=document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML=`<header><h1>USB hub skladu</h1><span id="secure-status" class="status"></span></header>
<main>
  <section class="card"><h2>Pripojeni</h2>
    <p class="muted">Kazde DEPO pripojte pres USB a priradte mu tym. Tlacitko muzete pouzit opakovane; vsechny porty sdileji tento hub a jeden serverovy endpoint.</p>
    <div class="row"><label>Token skladu<input id="mux-token" type="password" autocomplete="off"></label>
      <button id="save-token">Ulozit token</button><button id="add-depo">Pripojit dalsi DEPO</button></div>
    <div id="mux-error" class="error"></div>
  </section>
  <section class="card"><h2>Pripojena DEPA</h2><div id="depo-devices" class="depo-device-grid"></div></section>
  <section class="card"><h2>Stav spolecneho skladu</h2><div id="mux-storage" class="metrics"></div></section>
  <section class="card"><h2>Provoz</h2><pre id="mux-log" class="mux-log"></pre></section>
</main>`;

const tokenInput=document.querySelector<HTMLInputElement>("#mux-token")!;
const errorBox=document.querySelector<HTMLElement>("#mux-error")!;
const devicesBox=document.querySelector<HTMLElement>("#depo-devices")!;
const storageBox=document.querySelector<HTMLElement>("#mux-storage")!;
const logBox=document.querySelector<HTMLElement>("#mux-log")!;
const secureStatus=document.querySelector<HTMLElement>("#secure-status")!;
tokenInput.value=sessionStorage.getItem("recon-depo-token")??"";

const resourceLabels:Record<keyof ResourceStorage,string>={
  provisions:"Zasoby",silver:"Stribro",gold:"Zlato",stone:"Kamen",
  cut_stone:"Opracovany kamen",lumber:"Rezivo",hardwood:"Tvrde drevo",
};
const resourceOrder=Object.keys(resourceLabels) as Array<keyof ResourceStorage>;
const devices:HubDevice[]=[];
const logLines:string[]=[];
let latestStorage:ResourceStorage|undefined;
let messageSequence=0;
let teams:TeamConfig[]=[];

function log(message:string):void {
  logLines.push(`${new Date().toLocaleTimeString("cs-CZ")}  ${message}`);
  if(logLines.length>100)logLines.splice(0,logLines.length-100);
  logBox.textContent=logLines.join("\n");
  logBox.scrollTop=logBox.scrollHeight;
}

function escapeHtml(value:string):string {
  return value.replace(/[&<>"']/g,character=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[character]!);
}

function render():void {
  devicesBox.innerHTML=devices.length?devices.map(device=>{const team=teams.find(candidate=>candidate.id===device.teamId);return `<article class="depo-device" style="border-left:8px solid ${team?.color??"#b8aa8d"}">
    <strong>${escapeHtml(device.depoId??device.portLabel)}</strong>
    <span class="status">${escapeHtml(device.status)}</span>
    <small>${escapeHtml(device.portLabel)}</small>
    <label class="depo-team-select">Tym<select data-team-port="${device.id}" ${device.depoId?"":"disabled"}>
      <option value="">Vyberte tym</option>${teams.map(candidate=>`<option value="${candidate.id}" ${candidate.id===device.teamId?"selected":""}>${escapeHtml(candidate.displayName)}</option>`).join("")}
    </select></label>
    <small>${escapeHtml(device.lastActivity)}</small>
    <button class="danger" data-close-port="${device.id}">Odpojit</button>
  </article>`;}).join(""):`<p class="muted">Zatim neni pripojeno zadne DEPO.</p>`;
  storageBox.innerHTML=latestStorage?resourceOrder.map(resource=>`<div><small>${resourceLabels[resource]}</small><strong>${latestStorage![resource]}</strong></div>`).join(""):`<p class="muted">Stav se nacte po pripojeni prvniho DEPO.</p>`;
}

class HubDevice {
  readonly id=`port-${Math.random().toString(36).slice(2)}`;
  readonly portLabel:string;
  depoId:string|undefined;
  teamId:string|undefined;
  status="Pripojuji";
  lastActivity="Cekam na box";
  private buffer="";
  private closed=false;
  private writer:WritableStreamDefaultWriter<Uint8Array>|undefined;

  constructor(readonly port:SerialPortLike) {
    const info=port.getInfo();
    const vendor=info.usbVendorId?.toString(16).padStart(4,"0")??"----";
    const product=info.usbProductId?.toString(16).padStart(4,"0")??"----";
    this.portLabel=`USB ${vendor}:${product}`;
  }

  async start():Promise<void> {
    await this.port.open({baudRate:115200,bufferSize:4096});
    if(!this.port.readable||!this.port.writable)throw new Error("Serialni port nema datove proudy");
    this.writer=this.port.writable.getWriter();
    this.status="Port otevren"; render(); log(`${this.portLabel}: port otevren`);
    const reader=this.port.readable.getReader();
    const decoder=new TextDecoder();
    try {
      while(!this.closed) {
        const {value,done}=await reader.read();
        if(done)break;
        this.buffer+=decoder.decode(value,{stream:true});
        const lines=this.buffer.split(/\r?\n/); this.buffer=lines.pop()??"";
        for(const line of lines)this.handleLine(line);
      }
    } catch(error) {
      if(!this.closed){this.status="Chyba portu";this.lastActivity=(error as Error).message;log(`${this.portLabel}: ${(error as Error).message}`);render();}
    } finally { reader.releaseLock(); }
  }

  private handleLine(raw:string):void {
    const marker=raw.indexOf("RECON/1 ");
    if(marker<0)return;
    const parts=raw.slice(marker+8).trim().split(/\s+/);
    const command=parts[0];
    if(command==="HELLO"&&parts[1]) {
      this.depoId=parts[1];
      this.teamId=localStorage.getItem(`recon-depo-team:${this.depoId}`)??undefined;
      this.status=this.teamId?"Nacitam tym":"Vyberte tym";
      this.lastActivity="Box se ohlasil";render();
      this.requestStatus();
      return;
    }
    if(command==="DEPOSIT"&&parts.length===13) {
      const [depoId,requestId,cardUid,player,...rawCounters]=parts.slice(1);
      if(!depoId||!requestId||!cardUid||!player)return;
      const counters=rawCounters.map(Number);
      if(counters.length!==8||counters.some(value=>!Number.isInteger(value)))return;
      // The first numeric field is the card world revision, followed by seven counters.
      const values=counters.slice(1);
      const resources:Partial<ResourceStorage>={};
      resourceOrder.forEach((resource,index)=>{const amount=values[index]??0;if(amount>0)resources[resource]=amount;});
      this.depoId=depoId;
      if(!this.teamId){this.status="Vyberte tym";this.lastActivity="Kartu nelze odeslat bez tymu";void this.send(`ERROR ${requestId}`);render();return;}
      this.status="Prenos";this.lastActivity=`Karta ${cardUid}`;render();
      enqueue(this,{messageId:`${this.id}-${++messageSequence}`,type:"deposit",depoId,teamId:this.teamId,requestId,cardUid,playerNumericId:Number(player),resources});
      return;
    }
    if(command==="COMMITTED"&&parts[1]) {
      this.status="Online";this.lastActivity=`Karta vymazana: ${parts[1]}`;log(`${this.depoId??this.portLabel}: potvrzen zapis na kartu`);render();
    }
  }

  async send(line:string):Promise<void> {
    if(!this.writer)throw new Error("Port neni otevren");
    await this.writer.write(new TextEncoder().encode(`RECON/1 ${line}\n`));
  }

  assignTeam(teamId:string):void {
    this.teamId=teamId||undefined;
    if(this.depoId) {
      if(this.teamId)localStorage.setItem(`recon-depo-team:${this.depoId}`,this.teamId);
      else localStorage.removeItem(`recon-depo-team:${this.depoId}`);
    }
    this.status=this.teamId?"Nacitam tym":"Vyberte tym";
    this.lastActivity=this.teamId?"Overuji barvu tymu":"DEPO neni prirazeno";
    render();this.requestStatus();
  }

  requestStatus():void {
    if(!this.depoId||!this.teamId)return;
    enqueue(this,{messageId:`${this.id}-${++messageSequence}`,type:"status",depoId:this.depoId,teamId:this.teamId});
  }

  applyTeam(team:Pick<TeamConfig,"id"|"displayName"|"color">):void {
    this.teamId=team.id;this.status="Online";this.lastActivity=`Prirazeno: ${team.displayName}`;render();
  }

  async close():Promise<void> {
    this.closed=true;
    try{this.writer?.releaseLock();await this.port.close();}catch{}
    const index=devices.indexOf(this);if(index>=0)devices.splice(index,1);render();
  }
}

type Pending={device:HubDevice;message:MuxMessage};
let pending:Pending[]=[];
let flushTimer:number|undefined;
const inFlight=new Set<string>();

function enqueue(device:HubDevice,message:MuxMessage):void {
  const dedupe=message.type==="deposit"?`${message.depoId}:${message.requestId}`:message.messageId;
  if(inFlight.has(dedupe))return;
  inFlight.add(dedupe);pending.push({device,message});
  flushTimer??=window.setTimeout(()=>{flushTimer=undefined;void flush();},30);
}

async function flush():Promise<void> {
  const batch=pending;pending=[];
  if(!batch.length)return;
  const token=tokenInput.value.trim();
  try {
    if(!token)throw new Error("Nejprve ulozte token skladu");
    const response=await fetch("/api/world/depo-mux",{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${token}`},body:JSON.stringify({messages:batch.map(item=>item.message)})});
    const payload=await response.json() as {responses?:MuxResponse[];error?:string};
    if(!response.ok||!payload.responses)throw new Error(payload.error??`Server vratil ${response.status}`);
    for(const item of batch) {
      const result=payload.responses.find(candidate=>candidate.messageId===item.message.messageId);
      if(!result?.ok) {
        item.device.status="Chyba serveru";item.device.lastActivity=result?.error??"Chybi odpoved";
        if(item.message.type==="deposit")await item.device.send(`ERROR ${item.message.requestId}`);
        continue;
      }
      if(result.storage){latestStorage=result.storage;render();}
      if(!result.team)throw new Error("Server nevratil tymovou barvu");
      item.device.applyTeam(result.team);
      if(item.message.type==="status")await item.device.send(`READY ${item.message.depoId} ${result.sequence??0} ${result.team.id} ${result.team.color.replace(/^#/,"")}`);
      else {
        await item.device.send(`ACK ${item.message.requestId}`);
        item.device.status="Potvrzeno";item.device.lastActivity=`Server prijal kartu ${item.message.cardUid}`;
        log(`${item.message.depoId}: server prijal ${Object.entries(item.message.resources).map(([key,value])=>`${key}=${value}`).join(", ")}`);
      }
    }
    errorBox.textContent="";render();
  } catch(error) {
    const message=(error as Error).message;errorBox.textContent=message;log(`MUX: ${message}`);
    for(const item of batch)if(item.message.type==="deposit")await item.device.send(`ERROR ${item.message.requestId}`).catch(()=>{});
  } finally {
    for(const item of batch)inFlight.delete(item.message.type==="deposit"?`${item.message.depoId}:${item.message.requestId}`:item.message.messageId);
  }
}

async function connect(port:SerialPortLike):Promise<void> {
  if(devices.some(device=>device.port===port))return;
  const device=new HubDevice(port);devices.push(device);render();
  try{await device.start();}catch(error){device.status="Nelze otevrit";device.lastActivity=(error as Error).message;errorBox.textContent=device.lastActivity;render();}
}

document.querySelector("#save-token")!.addEventListener("click",()=>{sessionStorage.setItem("recon-depo-token",tokenInput.value.trim());errorBox.textContent="";log("Token ulozen pro tuto zalozku");});
document.querySelector("#add-depo")!.addEventListener("click",async()=>{try{if(!navigator.serial)throw new Error("Tento prohlizec nepodporuje Web Serial");await connect(await navigator.serial.requestPort());}catch(error){errorBox.textContent=(error as Error).message;}});
devicesBox.addEventListener("click",event=>{const button=(event.target as HTMLElement).closest<HTMLElement>("[data-close-port]");const device=devices.find(item=>item.id===button?.dataset.closePort);if(device)void device.close();});
devicesBox.addEventListener("change",event=>{const select=(event.target as HTMLElement).closest<HTMLSelectElement>("[data-team-port]");const device=devices.find(item=>item.id===select?.dataset.teamPort);if(device&&select)device.assignTeam(select.value);});

secureStatus.textContent=navigator.serial&&window.isSecureContext?"Web Serial pripraven":"Web Serial neni dostupny";
if(navigator.serial&&window.isSecureContext)void navigator.serial.getPorts().then(ports=>Promise.all(ports.map(connect))).catch(error=>{errorBox.textContent=(error as Error).message;});
void fetch("/api/admin/state").then(async response=>{if(!response.ok)throw new Error(`Nelze nacist tymy (${response.status})`);return response.json() as Promise<{state:{teams:TeamConfig[]}}>;}).then(payload=>{teams=payload.state.teams;render();}).catch(error=>{errorBox.textContent=(error as Error).message;});
render();
