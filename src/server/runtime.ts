import { MatchEngine, type CreateMatchInput } from "../domain/engine.js";
import { MatchStore, type StoredMapPreview, type StoredMatchSummary } from "../persistence/match-store.js";

export class MatchRuntime {
  private timer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private lastSnapshotSequence = 0;
  private closing: Promise<void> | undefined;
  private ticksPerSecond = 1;
  private readonly listeners=new Set<()=>void>();
  private readonly transitionKeys=new Set<string>();

  private constructor(private readonly dataDirectory:string, public engine: MatchEngine, public store: MatchStore) {}

  static async create(dataDirectory: string, input: CreateMatchInput): Promise<MatchRuntime> {
    const store = new MatchStore(dataDirectory, input.id);
    const engine = await MatchEngine.create(input, (event) => store.append(event));
    const runtime = new MatchRuntime(dataDirectory,engine, store);
    await runtime.snapshot();
    return runtime;
  }

  static async load(dataDirectory: string, matchId: string): Promise<MatchRuntime> {
    const store = new MatchStore(dataDirectory, matchId);
    const loaded = await store.load();
    const engine = MatchEngine.recover(loaded.state, (event) => store.append(event), loaded.lastSequence);
    const runtime = new MatchRuntime(dataDirectory,engine, store);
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
  hasTransitionRequest(requestId:string):boolean {
    return this.transitionKeys.has(requestId)||this.engine.state.processedIdempotencyKeys.includes(requestId);
  }

  async switchTo(matchId:string,requestId:string):Promise<void> {
    if (this.transitionKeys.has(requestId)||this.engine.state.id===matchId) return;
    this.transitionKeys.add(requestId);
    try {
      const replacement=await MatchRuntime.load(this.dataDirectory,matchId);
      await this.replace(replacement);
    } catch (error) { this.transitionKeys.delete(requestId); throw error; }
  }

  async createAndSwitch(input:CreateMatchInput,requestId:string,start:boolean,preview?:StoredMapPreview):Promise<void> {
    if (this.transitionKeys.has(requestId)||this.engine.state.processedIdempotencyKeys.includes(requestId)) return;
    this.transitionKeys.add(requestId);
    try {
      const replacement=await MatchRuntime.create(this.dataDirectory,{...input,idempotencyKey:requestId});
      if (preview) await replacement.store.writeMapPreview(preview);
      if (start) await replacement.execute(engine=>engine.start());
      await this.replace(replacement);
    } catch (error) { this.transitionKeys.delete(requestId); throw error; }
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

  private async enqueue(operation: () => Promise<void>): Promise<void> {
    const next=this.queue.then(async()=>{await operation();this.notify();});
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async replace(replacement:MatchRuntime):Promise<void> {
    const restartClock=this.timer!==undefined;
    this.stopClock();
    await this.enqueue(async()=>{
      if (this.engine.state.phase==="running") await this.engine.pause();
      await this.snapshot();
      this.engine=replacement.engine;
      this.store=replacement.store;
      this.lastSnapshotSequence=replacement.lastSnapshotSequence;
    });
    if (restartClock) this.startClock();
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
