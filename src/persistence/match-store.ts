import { access, mkdir, open, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { brotliCompress, brotliDecompress, constants } from "node:zlib";
import { promisify } from "node:util";
import { applyEvent } from "../domain/events.js";
import { compactBanditJourney, expandBanditJourney, type CompactBanditJourney } from "../domain/bandit-journey.js";
import type { OrganicMapOptions } from "../domain/organic-map.js";
import type { BanditJourney, DomainEvent, MatchPhase, MatchState, RoadMap } from "../domain/types.js";

interface SnapshotFileV1 {
  schemaVersion: 1;
  lastSequence: number;
  state: MatchState;
}

interface MapRef {hash:string;id:string}
type CompactMatchState=Omit<MatchState,"map"|"bandits">&{bandits:CompactBanditJourney[]};
interface SnapshotFileV2 {schemaVersion:2;lastSequence:number;mapRef:MapRef;state:CompactMatchState}
type SnapshotFile=SnapshotFileV1|SnapshotFileV2;
const matchIdPattern=/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const runtimeRegistryFilename="runtime-registry.json";

const compress=promisify(brotliCompress);
const decompress=promisify(brotliDecompress);

export interface LoadedMatch {
  state: MatchState;
  lastSequence: number;
  events: DomainEvent[];
}

export interface StoredMapPreview {
  schemaVersion:1|2;
  settings:OrganicMapOptions;
  map:RoadMap;
  stats:{pois:number;nodes:number;roads:number;playable:boolean};
}

export interface StoredMatchSummary {
  id:string;
  mapName:string;
  phase:MatchPhase;
  simMinute:number;
  createdAt:string;
  updatedAt:string;
}

export interface StoredRuntimeRegistry {
  schemaVersion:1;
  activeMatchId?:string;
  transitions:Record<string,string>;
}

export class MatchStore {
  readonly directory: string;
  readonly eventPath: string;
  readonly snapshotPath: string;
  readonly mapPreviewPath: string;
  readonly mapDirectory:string;
  private legacyEventEncodingFound=false;

  constructor(rootDirectory: string, readonly matchId: string) {
    if (!matchIdPattern.test(matchId)) throw new Error("Invalid match ID");
    this.directory = path.join(rootDirectory, matchId);
    this.eventPath = path.join(this.directory, "events.jsonl");
    this.snapshotPath = path.join(this.directory, "snapshot.json");
    this.mapPreviewPath = path.join(this.directory, "map-preview.json");
    this.mapDirectory=path.join(this.directory,"maps");
  }

  static async list(rootDirectory:string):Promise<StoredMatchSummary[]> {
    let entries;
    try { entries=await readdir(rootDirectory,{withFileTypes:true}); }
    catch (error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") return []; throw error; }
    const summaries=await Promise.all(entries.filter(entry=>entry.isDirectory()).map(async entry=>{
      try { return await new MatchStore(rootDirectory,entry.name).summary(); }
      catch { return undefined; }
    }));
    return summaries.filter((summary):summary is StoredMatchSummary=>summary!==undefined)
      .sort((left,right)=>right.updatedAt.localeCompare(left.updatedAt)||left.id.localeCompare(right.id));
  }

  static async readRuntimeRegistry(rootDirectory:string):Promise<StoredRuntimeRegistry> {
    try {
      const parsed=JSON.parse(await readFile(path.join(rootDirectory,runtimeRegistryFilename),"utf8")) as Partial<StoredRuntimeRegistry>;
      if (parsed.schemaVersion!==1||!parsed.transitions||typeof parsed.transitions!=="object"||Array.isArray(parsed.transitions)) throw new Error("Invalid runtime registry");
      const transitions=Object.fromEntries(Object.entries(parsed.transitions).filter(([requestId,matchId])=>requestId.length>0&&typeof matchId==="string"&&matchIdPattern.test(matchId)));
      const activeMatchId=typeof parsed.activeMatchId==="string"&&matchIdPattern.test(parsed.activeMatchId)?parsed.activeMatchId:undefined;
      return {schemaVersion:1,...(activeMatchId?{activeMatchId}:{}),transitions};
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code==="ENOENT") return {schemaVersion:1,transitions:{}};
      throw error;
    }
  }

  static async writeRuntimeRegistry(rootDirectory:string,registry:StoredRuntimeRegistry):Promise<void> {
    await mkdir(rootDirectory,{recursive:true});
    const target=path.join(rootDirectory,runtimeRegistryFilename);
    const temporaryPath=`${target}.${process.pid}-${randomUUID()}.tmp`;
    await writeFile(temporaryPath,JSON.stringify(registry),"utf8");
    const handle=await open(temporaryPath,"r");
    try { await handle.sync(); } finally { await handle.close(); }
    await rename(temporaryPath,target);
  }

  static async preferredMatchId(rootDirectory:string,requestedMatchId?:string):Promise<string|undefined> {
    if (requestedMatchId!==undefined) return requestedMatchId;
    const [registry,matches]=await Promise.all([this.readRuntimeRegistry(rootDirectory),this.list(rootDirectory)]);
    return matches.some(match=>match.id===registry.activeMatchId)?registry.activeMatchId:matches[0]?.id;
  }

  async summary():Promise<StoredMatchSummary> {
    const eventMetadata=await stat(this.eventPath);
    try {
      const snapshot=JSON.parse(await readFile(this.snapshotPath,"utf8")) as SnapshotFile;
      if (!snapshot.state||typeof snapshot.state.id!=="string"||typeof snapshot.state.simMinute!=="number") throw new Error("Invalid match snapshot");
      const snapshotMetadata=await stat(this.snapshotPath);
      const mapName=snapshot.schemaVersion===1?snapshot.state.map.name:(await this.loadMap(snapshot.mapRef)).name;
      return {
        id:snapshot.state.id,mapName,phase:snapshot.state.phase,simMinute:snapshot.state.simMinute,
        createdAt:eventMetadata.birthtime.toISOString(),updatedAt:snapshotMetadata.mtime.toISOString(),
      };
    } catch {
      const loaded=await this.load();
      return {
        id:loaded.state.id,mapName:loaded.state.map.name,phase:loaded.state.phase,simMinute:loaded.state.simMinute,
        createdAt:eventMetadata.birthtime.toISOString(),updatedAt:eventMetadata.mtime.toISOString(),
      };
    }
  }

  async append(event: DomainEvent): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const stored=await this.compactEvent(event);
    const handle = await open(this.eventPath, "a");
    try {
      await handle.write(`${JSON.stringify(stored)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async writeSnapshot(state: MatchState, lastSequence: number): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const temporaryPath = `${this.snapshotPath}.${process.pid}-${randomUUID()}.tmp`;
    const snapshot:SnapshotFileV2={schemaVersion:2,lastSequence,mapRef:await this.storeMap(state.map),state:this.compactState(state)};
    await writeFile(temporaryPath, JSON.stringify(snapshot), "utf8");
    const handle = await open(temporaryPath, "r");
    try { await handle.sync(); } finally { await handle.close(); }
    await rename(temporaryPath, this.snapshotPath);
  }

  async writeMapPreview(preview:Omit<StoredMapPreview,"schemaVersion">):Promise<void> {
    await mkdir(this.directory,{recursive:true});
    const temporaryPath=`${this.mapPreviewPath}.${process.pid}-${randomUUID()}.tmp`;
    const stored={schemaVersion:2,settings:preview.settings,mapRef:await this.storeMap(preview.map),stats:preview.stats};
    await writeFile(temporaryPath,JSON.stringify(stored),"utf8");
    const handle=await open(temporaryPath,"r");
    try { await handle.sync(); } finally { await handle.close(); }
    await rename(temporaryPath,this.mapPreviewPath);
  }

  async readMapPreview():Promise<StoredMapPreview|undefined> {
    try {
      const preview=JSON.parse(await readFile(this.mapPreviewPath,"utf8")) as StoredMapPreview|{schemaVersion:2;settings:OrganicMapOptions;mapRef:MapRef;stats:StoredMapPreview["stats"]};
      if (preview.schemaVersion===1&&"map" in preview&&preview.settings&&preview.map?.id&&preview.stats) return preview;
      if (preview.schemaVersion===2&&"mapRef" in preview&&preview.settings&&preview.stats) return {schemaVersion:2,settings:preview.settings,map:await this.loadMap(preview.mapRef),stats:preview.stats};
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code==="ENOENT"||error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  async load(): Promise<LoadedMatch> {
    const events = await this.readEvents();
    if (events.length === 0) throw new Error(`Match ${this.matchId} has no events`);
    const snapshot = await this.readSnapshot();
    let state: MatchState | undefined;
    let startIndex = 0;

    if (snapshot && snapshot.lastSequence <= events.at(-1)!.sequence) {
      const eventAtSnapshot = events.find((event) => event.sequence === snapshot.lastSequence);
      if (eventAtSnapshot) {
        state = structuredClone(snapshot.state);
        startIndex = events.indexOf(eventAtSnapshot) + 1;
      }
    }

    for (const event of events.slice(startIndex)) state = applyEvent(state, event);
    if (!state) throw new Error(`Match ${this.matchId} could not be reconstructed`);
    if (this.legacyEventEncodingFound) await this.rewriteCompactedEvents(events);
    return { state, lastSequence: events.at(-1)!.sequence, events };
  }

  async readEvents(): Promise<DomainEvent[]> {
    let contents: string;
    try {
      contents = await readFile(this.eventPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const lines = contents.split("\n");
    const events: DomainEvent[] = [];
    const validLines: string[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      if (line.trim() === "") continue;
      try {
        const event=JSON.parse(line) as DomainEvent;
        this.validateEvent(event,events.at(-1));
        if (this.usesLegacyStorage(event)) this.legacyEventEncodingFound=true;
        events.push(await this.expandEvent(event));
        validLines.push(line);
      } catch (error) {
        const isTail = lines.slice(index + 1).every((candidate) => candidate.trim() === "");
        if (!isTail) throw new Error(`Invalid event at line ${index + 1}: ${(error as Error).message}`);
        await this.quarantineTail(line, validLines);
      }
    }
    return events;
  }

  private validateEvent(event: DomainEvent, previous: DomainEvent | undefined): void {
    if (event.schemaVersion !== 1 || typeof event.sequence !== "number" || !event.type) throw new Error("Unsupported event shape");
    if (event.matchId !== this.matchId) throw new Error("Event belongs to another match");
    if (previous && event.sequence !== previous.sequence + 1) throw new Error("Event sequence is not contiguous");
    if (!previous && event.sequence !== 1) throw new Error("Event stream must begin at sequence 1");
  }

  private async quarantineTail(tail: string, validLines: string[]): Promise<void> {
    const quarantinePath = path.join(this.directory, `events.corrupt-tail-${Date.now()}.txt`);
    await writeFile(quarantinePath, `${tail}\n`, "utf8");
    await writeFile(this.eventPath, validLines.length > 0 ? `${validLines.join("\n")}\n` : "", "utf8");
  }

  private usesLegacyStorage(event:DomainEvent):boolean {
    if (event.type==="match.created") return "map" in (event.payload as object);
    if (event.type==="match.reset") return "map" in (event.payload as {state:object}).state;
    if (event.type==="match.mapConfigured") return "map" in (event.payload as object);
    if (event.type==="bandit.journeyStarted"||event.type==="bait.assigned") {
      return "segments" in (event.payload as {journey:object}).journey;
    }
    if (event.type==="bandit.journeysReplaced") {
      return (event.payload as {journeys:object[]}).journeys.some(journey=>"segments" in journey);
    }
    return false;
  }

  private async rewriteCompactedEvents(events:DomainEvent[]):Promise<void> {
    const temporaryPath=`${this.eventPath}.${process.pid}-${randomUUID()}.compact.tmp`;
    const compacted:DomainEvent[]=[];
    for (const event of events) compacted.push(await this.compactEvent(event));
    await writeFile(temporaryPath,`${compacted.map(event=>JSON.stringify(event)).join("\n")}\n`,"utf8");
    const handle=await open(temporaryPath,"r");
    try { await handle.sync(); } finally { await handle.close(); }
    await rename(temporaryPath,this.eventPath);
    this.legacyEventEncodingFound=false;
  }

  private async readSnapshot():Promise<SnapshotFileV1|undefined> {
    try {
      const parsed = JSON.parse(await readFile(this.snapshotPath, "utf8")) as SnapshotFile;
      if (typeof parsed.lastSequence!=="number"||!parsed.state) return undefined;
      if (parsed.schemaVersion===1) return parsed;
      if (parsed.schemaVersion===2&&parsed.mapRef) return {schemaVersion:1,lastSequence:parsed.lastSequence,state:this.expandState(parsed.state,await this.loadMap(parsed.mapRef))};
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  private compactState(state:MatchState):CompactMatchState {
    const {map:_,bandits,...rest}=state;
    return {...structuredClone(rest),bandits:bandits.map(journey=>structuredClone(compactBanditJourney(journey)))};
  }

  private expandState(state:CompactMatchState,map:RoadMap):MatchState {
    const bandits=state.bandits.map(journey=>expandBanditJourney(journey,map,state.config.speedKmPerHour.bandit,state.config.banditPauseMinutes));
    return {...structuredClone(state),map,bandits} as MatchState;
  }

  private async compactEvent(event:DomainEvent):Promise<DomainEvent> {
    const {payload:_,...metadata}=event;
    let payload:unknown=event.payload;
    if (event.type==="match.created") {
      const state=event.payload as MatchState;
      payload={...this.compactState(state),mapRef:await this.storeMap(state.map)};
    } else if (event.type==="match.reset") {
      const state=(event.payload as {state:MatchState}).state;
      payload={state:{...this.compactState(state),mapRef:await this.storeMap(state.map)}};
    } else if (event.type==="match.mapConfigured") {
      const payload=event.payload as {map:RoadMap;config:MatchState["config"];campNodeId:string};
      return {...structuredClone(metadata),payload:{mapRef:await this.storeMap(payload.map),config:structuredClone(payload.config),campNodeId:payload.campNodeId}};
    } else if (event.type==="bandit.journeyStarted"||event.type==="bait.assigned") {
      const payload=event.payload as {journey:CompactBanditJourney;[key:string]:unknown};
      const {journey,...rest}=payload;
      return {...structuredClone(metadata),payload:{...structuredClone(rest),journey:structuredClone(compactBanditJourney(journey as BanditJourney))}};
    } else if (event.type==="bandit.journeysReplaced") {
      const payload=event.payload as {banditId:string;journeys:CompactBanditJourney[]};
      return {...structuredClone(metadata),payload:{banditId:payload.banditId,journeys:payload.journeys.map(journey=>structuredClone(compactBanditJourney(journey as BanditJourney)))}};
    }
    return {...structuredClone(metadata),payload:structuredClone(payload)};
  }

  private async expandEvent(event:DomainEvent):Promise<DomainEvent> {
    const expanded=structuredClone(event);
    if (event.type==="match.created"&&!(event.payload as {map?:RoadMap}).map) {
      const {mapRef,...state}=event.payload as CompactMatchState&{mapRef:MapRef};
      expanded.payload=this.expandState(state,await this.loadMap(mapRef));
    } else if (event.type==="match.reset") {
      const stored=(event.payload as {state:CompactMatchState&{map?:RoadMap;mapRef?:MapRef}}).state;
      if (!stored.map&&stored.mapRef) {
        const {mapRef,map:_,...state}=stored;
        expanded.payload={state:this.expandState(state as CompactMatchState,await this.loadMap(mapRef))};
      }
    } else if (event.type==="match.mapConfigured"&&!(event.payload as {map?:RoadMap}).map) {
      const payload=event.payload as {mapRef:MapRef;config:MatchState["config"];campNodeId:string};
      expanded.payload={map:await this.loadMap(payload.mapRef),config:payload.config,campNodeId:payload.campNodeId};
    }
    return expanded;
  }

  private async storeMap(map:RoadMap):Promise<MapRef> {
    const json=JSON.stringify(map); const hash=createHash("sha256").update(json).digest("hex");
    const reference={hash,id:map.id}; const target=path.join(this.mapDirectory,`${hash}.json.br`);
    try { await access(target); return reference; } catch {}
    await mkdir(this.mapDirectory,{recursive:true});
    const temporary=`${target}.${process.pid}-${randomUUID()}.tmp`;
    const contents=await compress(Buffer.from(json),{params:{[constants.BROTLI_PARAM_QUALITY]:5}});
    await writeFile(temporary,contents); await rename(temporary,target);
    return reference;
  }

  private async loadMap(reference:MapRef):Promise<RoadMap> {
    const compressed=await readFile(path.join(this.mapDirectory,`${reference.hash}.json.br`));
    const json=(await decompress(compressed)).toString("utf8");
    if (createHash("sha256").update(json).digest("hex")!==reference.hash) throw new Error("Stored map content does not match map reference");
    const map=JSON.parse(json) as RoadMap;
    if (map.id!==reference.id) throw new Error("Stored map reference does not match map ID");
    return map;
  }
}
