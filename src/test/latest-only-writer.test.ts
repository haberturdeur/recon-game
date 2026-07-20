import assert from "node:assert/strict";
import test from "node:test";
import { LatestOnlyWriter } from "../server/latest-only-writer.js";

test("a blocked live client receives only the newest pending update after drain",()=>{
  const writes:string[]=[];
  const writer=new LatestOnlyWriter(message=>{writes.push(message);return writes.length>1;});
  writer.publish(()=>"first");
  for (let index=2;index<=1_000;index++) writer.publish(()=>`update-${index}`);
  writer.writeOptional("keepalive");
  assert.deepEqual(writes,["first"]);

  writer.drain();
  assert.deepEqual(writes,["first","update-1000"]);
});
