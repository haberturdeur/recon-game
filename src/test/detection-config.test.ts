import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig } from "../domain/synthetic-map.js";

test("default detection ranges reflect each source role",()=>{
  const curves=defaultConfig.defaultDetectionCurves;
  const maximum=(source:keyof typeof curves)=>curves[source].at(-1)?.distanceKm;
  assert.deepEqual({base:maximum("base"),outpost:maximum("outpost"),scout:maximum("scout"),scoutTravel:maximum("scoutTravel"),patrol:maximum("patrol")},{base:20,outpost:55,scout:12,scoutTravel:undefined,patrol:5});
  assert.equal(new Set(Object.values(curves)).size,Object.keys(curves).length,"source types must not share mutable curve arrays");
});
