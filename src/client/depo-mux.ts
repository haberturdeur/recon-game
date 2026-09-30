import type { DepoNotification, ResourceStorage, ResourceWithdrawal, TeamConfig } from "../domain/types.js";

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

type MuxMessage=({messageId:string;type:"status"|"withdrawn";depoId:string;teamId:string;revision:number;resources:ResourceStorage;withdrawalId?:string})
  |{messageId:string;type:"noticeAck";depoId:string;teamId:string;notificationId:string};
type MuxResponse={messageId:string;depoId?:string;ok:boolean;sequence?:number;storage?:ResourceStorage;withdrawals?:ResourceWithdrawal[];notifications?:DepoNotification[];error?:string;team?:Pick<TeamConfig,"id"|"displayName"|"color">};

const app=document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML=`<header><h1>USB hub skladu</h1><span id="secure-status" class="status"></span></header>
<main>
  <section class="card"><h2>Pripojeni</h2>
    <p class="muted">Kazde DEPO je hlavni fyzicka truhla jednoho tymu. Pripojte je pres USB a kazdemu priradte jiny tym. Server pouze posila pozadavky na vydej.</p>
    <div class="row"><button id="add-depo">Pripojit dalsi DEPO</button></div>
    <div id="mux-error" class="error"></div>
  </section>
  <section><h2>Pripojena DEPA</h2><div id="depo-devices" class="depo-device-grid"></div></section>
  <section class="card"><h2>Provoz</h2><pre id="mux-log" class="mux-log"></pre></section>
</main>`;

const errorBox=document.querySelector<HTMLElement>("#mux-error")!;
const devicesBox=document.querySelector<HTMLElement>("#depo-devices")!;
const logBox=document.querySelector<HTMLElement>("#mux-log")!;
const secureStatus=document.querySelector<HTMLElement>("#secure-status")!;

const resourceLabels:Record<keyof ResourceStorage,string>={
  provisions:"Zasoby",silver:"Stribro",hide:"Kuze",lumber:"Rezivo",
};
const resourceOrder=Object.keys(resourceLabels) as Array<keyof ResourceStorage>;
const devices:HubDevice[]=[];
const logLines:string[]=[];
let messageSequence=0;
let teams:TeamConfig[]=[];
let deviceRosterSignature="";

function log(message:string):void {
  logLines.push(`${new Date().toLocaleTimeString("cs-CZ")}  ${message}`);
  if(logLines.length>100)logLines.splice(0,logLines.length-100);
  logBox.textContent=logLines.join("\n");
  logBox.scrollTop=logBox.scrollHeight;
}

function escapeHtml(value:string):string {
  return value.replace(/[&<>"']/g,character=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[character]!);
}

function serialReportText(value:string):string {
  return value.normalize("NFD").replace(/\p{M}/gu,"").replace(/[—–]/g,"-").replace(/[^\x20-\x7e\n]/g,"?");
}

function render():void {
  const rosterSignature=JSON.stringify([devices.map(device=>device.id),teams.map(team=>[team.id,team.displayName])]);
  if(rosterSignature!==deviceRosterSignature) {
    deviceRosterSignature=rosterSignature;
    devicesBox.innerHTML=devices.length?devices.map(device=>`<article class="card depo-device depo-box-card" data-device-port="${device.id}">
      <div class="depo-box-heading"><strong data-device-name></strong><span class="status" data-device-status></span><small data-device-port-label></small></div>
      <label class="depo-team-select">Tym<select data-team-port="${device.id}">
        <option value="">Vyberte tym</option>${teams.map(candidate=>`<option value="${candidate.id}">${escapeHtml(candidate.displayName)}</option>`).join("")}
      </select></label>
      <div class="depo-adjustments">${resourceOrder.map(resource=>`<label class="depo-resource-tile"><span>${resourceLabels[resource]}</span><output data-device-resource="${resource}">0</output><small>Zmena</small><input data-adjust-resource="${resource}" type="number" step="1" value="0" inputmode="numeric" aria-label="Zmena: ${resourceLabels[resource]}"></label>`).join("")}</div>
      <small class="depo-box-activity" data-device-activity></small>
      <div class="depo-box-actions"><button class="secondary" data-adjust-port="${device.id}">Upravit sklad</button><button class="danger" data-close-port="${device.id}">Odpojit</button></div>
    </article>`).join(""):`<p class="muted">Zatim neni pripojeno zadne DEPO.</p>`;
  }
  for(const device of devices) {
    const card=devicesBox.querySelector<HTMLElement>(`[data-device-port="${device.id}"]`)!;
    const team=teams.find(candidate=>candidate.id===device.teamId);
    card.style.borderLeft=`8px solid ${team?.color??"#b8aa8d"}`;
    card.querySelector<HTMLElement>("[data-device-name]")!.textContent=device.depoId??device.portLabel;
    card.querySelector<HTMLElement>("[data-device-status]")!.textContent=device.status;
    card.querySelector<HTMLElement>("[data-device-port-label]")!.textContent=device.portLabel;
    card.querySelector<HTMLElement>("[data-device-activity]")!.textContent=device.lastActivity;
    const select=card.querySelector<HTMLSelectElement>("[data-team-port]")!;
    select.disabled=!device.depoId;
    if(document.activeElement!==select)select.value=device.teamId??"";
    card.querySelector<HTMLButtonElement>("[data-adjust-port]")!.disabled=!device.depoId;
    for(const resource of resourceOrder)card.querySelector<HTMLOutputElement>(`[data-device-resource="${resource}"]`)!.value=String(device.resourceQuantity(resource));
  }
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
  private revision=0;
  private resources:ResourceStorage={provisions:0,silver:0,hide:0,lumber:0};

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
    if(command==="HELLO"&&parts.length===7&&parts[1]) {
      this.depoId=parts[1];
      const values=parts.slice(2).map(Number);
      if(values.some(value=>!Number.isSafeInteger(value)||value<0))return;
      this.revision=values[0]!;
      this.resources=Object.fromEntries(resourceOrder.map((resource,index)=>[resource,values[index+1]!])) as ResourceStorage;
      this.teamId=localStorage.getItem(`recon-depo-team:${this.depoId}`)??undefined;
      this.status=this.teamId?"Nacitam tym":"Vyberte tym";
      this.lastActivity="Box se ohlasil";render();
      this.requestStatus();
      return;
    }
    if(command==="WITHDRAWN"&&parts.length===7&&parts[1]) {
      const values=parts.slice(2).map(Number);
      if(values.some(value=>!Number.isSafeInteger(value)||value<0)||!this.depoId||!this.teamId)return;
      this.revision=values[0]!;
      this.resources=Object.fromEntries(resourceOrder.map((resource,index)=>[resource,values[index+1]!])) as ResourceStorage;
      this.status="Online";this.lastActivity=`Vydej potvrzen: ${parts[1]}`;render();
      enqueue(this,{messageId:`${this.id}-${++messageSequence}`,type:"withdrawn",depoId:this.depoId,teamId:this.teamId,withdrawalId:parts[1],revision:this.revision,resources:this.resources});
      return;
    }
    if(command==="WITHDRAW_ERROR"&&parts[1]) {
      this.status="Nedostatek v truhle";this.lastActivity=`Vydej odmitnut: ${parts[1]}`;
      log(`${this.depoId??this.portLabel}: fyzicka truhla nema dost surovin pro ${parts[1]}`);render();
      return;
    }
    if(command==="ADJUSTED"&&parts.length===6) {
      const values=parts.slice(1).map(Number);
      if(values.some(value=>!Number.isSafeInteger(value)||value<0)||!this.depoId||!this.teamId)return;
      this.revision=values[0]!;
      this.resources=Object.fromEntries(resourceOrder.map((resource,index)=>[resource,values[index+1]!])) as ResourceStorage;
      this.status="Online";this.lastActivity="Stav skladu upraven";render();this.requestStatus();
      return;
    }
    if(command==="ADJUST_ERROR"&&parts[1]) {
      this.status="Uprava odmitnuta";
      this.lastActivity=parts[1]==="BUSY"?"Nejdrive dokončete operaci s kartou":"Uprava by vytvorila neplatny stav";
      log(`${this.depoId??this.portLabel}: ${this.lastActivity}`);render();
      return;
    }
    if(command==="NOTICE_ACK"&&parts[1]&&this.depoId&&this.teamId) {
      enqueue(this,{messageId:`${this.id}-${++messageSequence}`,type:"noticeAck",depoId:this.depoId,teamId:this.teamId,notificationId:parts[1]});
      return;
    }
    if(command==="CARD"&&parts[1]) {
      const values=parts.slice(2).map(Number);
      const action=parts[1]==="DEPOSITED"?"Vklad":parts[1]==="WITHDRAWN"?"Vydej":parts[1];
      if(values.length===4&&values.every(value=>Number.isSafeInteger(value)&&value>=0)) {
        const sign=parts[1]==="WITHDRAWN"?"-":"+";
        const deltas=resourceOrder.map((resource,index)=>`${resourceLabels[resource]} ${sign}${values[index]}`).join(" · ");
        this.status="Online";this.lastActivity=`${action}: ${deltas}`;
      } else {
        this.status="Online";this.lastActivity=parts.slice(1).join(" ");
      }
      log(`${this.depoId??this.portLabel}: ${this.lastActivity}`);render();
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
    enqueue(this,{messageId:`${this.id}-${++messageSequence}`,type:"status",depoId:this.depoId,teamId:this.teamId,revision:this.revision,resources:this.resources});
  }

  applyTeam(team:Pick<TeamConfig,"id"|"displayName"|"color">):void {
    this.teamId=team.id;this.status="Online";this.lastActivity=`Prirazeno: ${team.displayName}`;render();
  }

  resourceQuantity(resource:keyof ResourceStorage):number { return this.resources[resource]; }

  async adjustStorage(deltas:ResourceStorage):Promise<void> {
    this.status="Upravuji";this.lastActivity="Posilam upravu fyzicke truhle";render();
    await this.send(`ADJUST ${resourceOrder.map(resource=>deltas[resource]).join(" ")}`);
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
  const dedupe=message.type==="withdrawn"?`${message.depoId}:${message.withdrawalId}`
    :message.type==="noticeAck"?`${message.depoId}:${message.notificationId}`:message.messageId;
  if(inFlight.has(dedupe))return;
  inFlight.add(dedupe);pending.push({device,message});
  flushTimer??=window.setTimeout(()=>{flushTimer=undefined;void flush();},30);
}

async function flush():Promise<void> {
  const batch=pending;pending=[];
  if(!batch.length)return;
  try {
    const response=await fetch("/api/world/depo-mux",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({messages:batch.map(item=>item.message)})});
    const payload=await response.json() as {responses?:MuxResponse[];error?:string};
    if(!response.ok||!payload.responses)throw new Error(payload.error??`Server vratil ${response.status}`);
    for(const item of batch) {
      const result=payload.responses.find(candidate=>candidate.messageId===item.message.messageId);
      if(!result?.ok) {
        item.device.status="Chyba serveru";item.device.lastActivity=result?.error??"Chybi odpoved";
        continue;
      }
      if(!result.team)throw new Error("Server nevratil tymovou barvu");
      item.device.applyTeam(result.team);
      if(item.message.type==="status")await item.device.send(`READY ${item.message.depoId} ${result.sequence??0} ${result.team.id} ${result.team.color.replace(/^#/,"")}`);
      for(const withdrawal of result.withdrawals??[]) {
        const values=resourceOrder.map(resource=>withdrawal.resources[resource]??0);
        await item.device.send(`WITHDRAW ${withdrawal.id} ${values.join(" ")}`);
      }
      for(const notification of result.notifications??[]) {
        const title=encodeURIComponent(serialReportText(notification.titleCs));
        const body=encodeURIComponent(serialReportText(notification.bodyCs));
        await item.device.send(`NOTICE ${notification.id} ${title} ${body}`);
      }
    }
    errorBox.textContent="";render();
  } catch(error) {
    const message=(error as Error).message;errorBox.textContent=message;log(`MUX: ${message}`);
  } finally {
    for(const item of batch)inFlight.delete(item.message.type==="withdrawn"?`${item.message.depoId}:${item.message.withdrawalId}`
      :item.message.type==="noticeAck"?`${item.message.depoId}:${item.message.notificationId}`:item.message.messageId);
  }
}

async function connect(port:SerialPortLike):Promise<void> {
  if(devices.some(device=>device.port===port))return;
  const device=new HubDevice(port);devices.push(device);render();
  try{await device.start();}catch(error){device.status="Nelze otevrit";device.lastActivity=(error as Error).message;errorBox.textContent=device.lastActivity;render();}
}

document.querySelector("#add-depo")!.addEventListener("click",async()=>{try{if(!navigator.serial)throw new Error("Tento prohlizec nepodporuje Web Serial");await connect(await navigator.serial.requestPort());}catch(error){errorBox.textContent=(error as Error).message;}});
devicesBox.addEventListener("click",event=>{
  const target=event.target as HTMLElement;
  const closeButton=target.closest<HTMLElement>("[data-close-port]");
  const closingDevice=devices.find(item=>item.id===closeButton?.dataset.closePort);
  if(closingDevice){void closingDevice.close();return;}
  const adjustButton=target.closest<HTMLButtonElement>("[data-adjust-port]");
  const device=devices.find(item=>item.id===adjustButton?.dataset.adjustPort);
  const card=adjustButton?.closest<HTMLElement>("[data-device-port]");
  if(!device||!card)return;
  const deltas=Object.fromEntries(resourceOrder.map(resource=>[resource,Number(card.querySelector<HTMLInputElement>(`[data-adjust-resource="${resource}"]`)!.value)])) as ResourceStorage;
  if(resourceOrder.some(resource=>!Number.isSafeInteger(deltas[resource])||deltas[resource]<-2_147_483_648||deltas[resource]>2_147_483_647)) { errorBox.textContent="Zmeny musi byt cela cisla v platnem rozsahu.";return; }
  if(resourceOrder.every(resource=>deltas[resource]===0)) { errorBox.textContent="Zadejte alespon jednu nenulovou zmenu.";return; }
  if(!window.confirm(`Upravit fyzicky sklad ${device.depoId??"DEPO"}?\n\n${resourceOrder.map(resource=>`${resourceLabels[resource]}: ${deltas[resource]>=0?"+":""}${deltas[resource]}`).join("\n")}`))return;
  errorBox.textContent="";
  void device.adjustStorage(deltas).then(()=>{
    for(const input of card.querySelectorAll<HTMLInputElement>("[data-adjust-resource]"))input.value="0";
  }).catch(error=>{errorBox.textContent=(error as Error).message;});
});
devicesBox.addEventListener("change",event=>{const select=(event.target as HTMLElement).closest<HTMLSelectElement>("[data-team-port]");const device=devices.find(item=>item.id===select?.dataset.teamPort);if(device&&select)device.assignTeam(select.value);});

secureStatus.textContent=navigator.serial&&window.isSecureContext?"Web Serial pripraven":"Web Serial neni dostupny";
if(navigator.serial&&window.isSecureContext)void navigator.serial.getPorts().then(ports=>Promise.all(ports.map(connect))).catch(error=>{errorBox.textContent=(error as Error).message;});
void fetch("/api/admin/state").then(async response=>{if(!response.ok)throw new Error(`Nelze nacist tymy (${response.status})`);return response.json() as Promise<{state:{teams:TeamConfig[]}}>;}).then(payload=>{teams=payload.state.teams;render();}).catch(error=>{errorBox.textContent=(error as Error).message;});
render();
