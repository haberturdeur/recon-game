import { MatchEngine, type CreateMatchInput } from "../domain/engine.js";
import { MatchStore, type StoredMapPreview, type StoredMatchSummary, type StoredRuntimeRegistry } from "../persistence/match-store.js";

export class MatchRuntime {
  private timer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private lastSnapshotSequence = 0;
  private closing: Promise<void> | undefined;
  private ticksPerSecond = 1;
  private readonly listeners=new Set<()=>void>();

  private constructor(private readonly dataDirectory:string, public engine: MatchEngine, public store: MatchStore, private runtimeRegistry:StoredRuntimeRegistry) {}

  static async create(dataDirectory: string, input: CreateMatchInput): Promise<MatchRuntime> {
    const store = new MatchStore(dataDirectory, input.id);
    const engine = await MatchEngine.create(input, (event) => store.append(event));
    const runtime = new MatchRuntime(dataDirectory,engine,store,await MatchStore.readRuntimeRegistry(dataDirectory));
    await runtime.snapshot();
    return runtime;
  }

  static async load(dataDirectory: string, matchId: string): Promise<MatchRuntime> {
    const store = new MatchStore(dataDirectory, matchId);
    const loaded = await store.load();
    const engine = MatchEngine.recover(loaded.state, (event) => store.append(event), loaded.lastSequence);
    const runtime = new MatchRuntime(dataDirectory,engine,store,await MatchStore.readRuntimeRegistry(dataDirectory));
    runtime.lastSnapshotSequence = loaded.lastSequence;
    if (engine.state.phase === "running") await engine.pause();
    await runtime.snapshot();
    return runtime;
  }

  startClock(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.enqueue(async () => {
        await this.engine.tick(1);
        await this.snapshotIfNeeded();
      });
    }, 1_000 / this.ticksPerSecond);
  }

  get currentTicksPerSecond(): number { return this.ticksPerSecond; }

  setTicksPerSecond(value: number): void {
    if (!Number.isFinite(value) || value < 0.25 || value > 50) {
      throw new Error("TPS must be between 0.25 and 50");
    }
    const wasRunning = this.timer !== undefined;
    this.stopClock();
    this.ticksPerSecond = value;
    if (wasRunning) this.startClock();
    this.notify();
  }

  async listMatches():Promise<StoredMatchSummary[]> {
    const matches=await MatchStore.list(this.dataDirectory);
    const active=matches.find(match=>match.id===this.engine.state.id);
    const current:StoredMatchSummary={
      id:this.engine.state.id,mapName:this.engine.state.map.name,phase:this.engine.state.phase,simMinute:this.engine.state.simMinute,
      createdAt:active?.createdAt??new Date().toISOString(),
      updatedAt:active?.updatedAt??new Date().toISOString(),
    };
    return [current,...matches.filter(match=>match.id!==current.id)];
  }

  transitionResult(requestId:string):string|undefined {
    return Object.hasOwn(this.runtimeRegistry.transitions,requestId)?this.runtimeRegistry.transitions[requestId]:undefined;
  }

  async activate():Promise<void> {
    await this.persistRuntimeSelection(this.engine.state.id);
  }

  async switchTo(matchId:string,requestId:string):Promise<string> {
    const sourceMatchId=this.engine.state.id;
    return this.runTransition(async()=>{
      const previous=this.transitionResult(requestId);
      if (previous) return previous;
      if (this.engine.state.id!==sourceMatchId) throw new Error("Active match changed during transition");
      if (sourceMatchId===matchId) { await this.persistRuntimeSelection(matchId,requestId); return matchId; }
      const replacement=await MatchRuntime.load(this.dataDirectory,matchId);
      await this.adopt(replacement,requestId);
      return matchId;
    });
  }

  async createAndSwitch(input:CreateMatchInput,requestId:string,start:boolean,preview?:StoredMapPreview,sourceMatchId=this.engine.state.id):Promise<string> {
    return this.runTransition(async()=>{
      const previous=this.transitionResult(requestId);
      if (previous) return previous;
      if (this.engine.state.id!==sourceMatchId) throw new Error("Active match changed during transition");
      const replacement=await MatchRuntime.create(this.dataDirectory,{...input,idempotencyKey:requestId});
      if (preview) await replacement.store.writeMapPreview(preview);
      if (start) await replacement.execute(engine=>engine.start());
      await this.adopt(replacement,requestId);
      return input.id;
    });
  }

  subscribe(listener:()=>void):()=>void {
    this.listeners.add(listener);
    return ()=>this.listeners.delete(listener);
  }

  stopClock(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async execute<T>(operation: (engine: MatchEngine) => Promise<T>): Promise<T> {
    let result!: T;
    await this.enqueue(async () => {
      result = await operation(this.engine);
      await this.snapshotIfNeeded();
    });
    return result;
  }

  close(): Promise<void> {
    this.closing ??= this.performClose();
    return this.closing;
  }

  private async performClose(): Promise<void> {
    this.stopClock();
    await this.queue;
    if (this.engine.state.phase === "running") await this.engine.pause();
    await this.snapshot();
  }

  private async enqueue<T>(operation: () => Promise<T>): Promise<T> {
    let result!:T;
    const next=this.queue.then(async()=>{result=await operation();this.notify();});
    this.queue = next.catch(() => undefined);
    await next;
    return result;
  }

  private async runTransition<T>(operation:()=>Promise<T>):Promise<T> {
    const restartClock=this.timer!==undefined;
    this.stopClock();
    try { return await this.enqueue(operation); }
    finally { if (restartClock&&!this.closing) this.startClock(); }
  }

  private async adopt(replacement:MatchRuntime,requestId:string):Promise<void> {
    if (this.engine.state.phase==="running") await this.engine.pause();
    await this.snapshot();
    await this.persistRuntimeSelection(replacement.engine.state.id,requestId);
    this.engine=replacement.engine;
    this.store=replacement.store;
    this.lastSnapshotSequence=replacement.lastSnapshotSequence;
  }

  private async persistRuntimeSelection(matchId:string,requestId?:string):Promise<void> {
    const transitions={...this.runtimeRegistry.transitions,...(requestId?{[requestId]:matchId}:{})};
    const registry:StoredRuntimeRegistry={schemaVersion:1,activeMatchId:matchId,transitions};
    await MatchStore.writeRuntimeRegistry(this.dataDirectory,registry);
    this.runtimeRegistry=registry;
  }

  private notify():void {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* One stale client must not block a match switch. */ }
    }
  }

  private async snapshotIfNeeded(): Promise<void> {
    if (this.engine.lastSequence - this.lastSnapshotSequence >= 25) await this.snapshot();
  }

  private async snapshot(): Promise<void> {
    await this.store.writeSnapshot(this.engine.state, this.engine.lastSequence);
    this.lastSnapshotSequence = this.engine.lastSequence;
  }
}
