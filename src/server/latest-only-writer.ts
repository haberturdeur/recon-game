export class LatestOnlyWriter {
  private blocked=false;
  private pending:(()=>string)|undefined;

  constructor(private readonly write:(message:string)=>boolean) {}

  publish(message:()=>string):void {
    if (this.blocked) { this.pending=message; return; }
    this.blocked=!this.write(message());
  }

  writeOptional(message:string):void {
    if (!this.blocked) this.blocked=!this.write(message);
  }

  drain():void {
    this.blocked=false;
    const pending=this.pending;
    this.pending=undefined;
    if (pending) this.publish(pending);
  }
}
