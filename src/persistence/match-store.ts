import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { applyEvent } from "../domain/events.js";
import type { OrganicMapOptions } from "../domain/organic-map.js";
import type { DomainEvent, MatchState, RoadMap } from "../domain/types.js";

interface SnapshotFile {
  schemaVersion: 1;
  lastSequence: number;
  state: MatchState;
}

export interface LoadedMatch {
  state: MatchState;
  lastSequence: number;
  events: DomainEvent[];
}

export interface StoredMapPreview {
  schemaVersion:1;
  settings:OrganicMapOptions;
  map:RoadMap;
  stats:{pois:number;nodes:number;roads:number;playable:boolean};
}

export class MatchStore {
  readonly directory: string;
  readonly eventPath: string;
  readonly snapshotPath: string;
  readonly mapPreviewPath: string;

  constructor(rootDirectory: string, readonly matchId: string) {
    this.directory = path.join(rootDirectory, matchId);
    this.eventPath = path.join(this.directory, "events.jsonl");
    this.snapshotPath = path.join(this.directory, "snapshot.json");
    this.mapPreviewPath = path.join(this.directory, "map-preview.json");
  }

  async append(event: DomainEvent): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const handle = await open(this.eventPath, "a");
    try {
      await handle.write(`${JSON.stringify(event)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async writeSnapshot(state: MatchState, lastSequence: number): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const temporaryPath = `${this.snapshotPath}.${process.pid}-${randomUUID()}.tmp`;
    const snapshot: SnapshotFile = { schemaVersion: 1, lastSequence, state: structuredClone(state) };
    await writeFile(temporaryPath, JSON.stringify(snapshot), "utf8");
    const handle = await open(temporaryPath, "r");
    try { await handle.sync(); } finally { await handle.close(); }
    await rename(temporaryPath, this.snapshotPath);
  }

  async writeMapPreview(preview:Omit<StoredMapPreview,"schemaVersion">):Promise<void> {
    await mkdir(this.directory,{recursive:true});
    const temporaryPath=`${this.mapPreviewPath}.${process.pid}-${randomUUID()}.tmp`;
    await writeFile(temporaryPath,JSON.stringify({schemaVersion:1,...preview} satisfies StoredMapPreview),"utf8");
    const handle=await open(temporaryPath,"r");
    try { await handle.sync(); } finally { await handle.close(); }
    await rename(temporaryPath,this.mapPreviewPath);
  }

  async readMapPreview():Promise<StoredMapPreview|undefined> {
    try {
      const preview=JSON.parse(await readFile(this.mapPreviewPath,"utf8")) as StoredMapPreview;
      if (preview.schemaVersion!==1||!preview.settings||!preview.map?.id||!preview.stats) return undefined;
      return preview;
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
        const event = JSON.parse(line) as DomainEvent;
        this.validateEvent(event, events.at(-1));
        events.push(event);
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

  private async readSnapshot(): Promise<SnapshotFile | undefined> {
    try {
      const parsed = JSON.parse(await readFile(this.snapshotPath, "utf8")) as SnapshotFile;
      if (parsed.schemaVersion !== 1 || typeof parsed.lastSequence !== "number" || !parsed.state) return undefined;
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return undefined;
      throw error;
    }
  }
}
