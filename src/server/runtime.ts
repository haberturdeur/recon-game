import { MatchEngine, type CreateMatchInput } from "../domain/engine.js";
import { MatchStore } from "../persistence/match-store.js";

export class MatchRuntime {
  private timer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private lastSnapshotSequence = 0;
  private closing: Promise<void> | undefined;
  private ticksPerSecond = 1;
  private readonly listeners=new Set<()=>void>();

  private constructor(readonly engine: MatchEngine, readonly store: MatchStore) {}

  static async create(dataDirectory: string, input: CreateMatchInput): Promise<MatchRuntime> {
    const store = new MatchStore(dataDirectory, input.id);
    const engine = await MatchEngine.create(input, (event) => store.append(event));
    const runtime = new MatchRuntime(engine, store);
    await runtime.snapshot();
    return runtime;
  }

  static async load(dataDirectory: string, matchId: string): Promise<MatchRuntime> {
    const store = new MatchStore(dataDirectory, matchId);
    const loaded = await store.load();
    const engine = MatchEngine.recover(loaded.state, (event) => store.append(event), loaded.lastSequence);
    const runtime = new MatchRuntime(engine, store);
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

  private notify():void { for (const listener of this.listeners) listener(); }

  private async snapshotIfNeeded(): Promise<void> {
    if (this.engine.lastSequence - this.lastSnapshotSequence >= 25) await this.snapshot();
  }

  private async snapshot(): Promise<void> {
    await this.store.writeSnapshot(this.engine.state, this.engine.lastSequence);
    this.lastSnapshotSequence = this.engine.lastSequence;
  }
}
