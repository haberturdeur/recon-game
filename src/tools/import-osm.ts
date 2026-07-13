import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { convertOverpassToRoadMap, defaultMinimumDeadEndRoadKm, overpassQuery, type OverpassResponse } from "../maps/osm-import.js";

function argumentsMap(values: string[]): Map<string,string> {
  const result = new Map<string,string>();
  for (let index=0; index<values.length; index+=1) {
    const key=values[index]!;
    if (!key.startsWith("--")) continue;
    const value=values[index+1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    result.set(key.slice(2),value);
    index+=1;
  }
  return result;
}

const args=argumentsMap(process.argv.slice(2));
const bboxText=args.get("bbox");
if (!bboxText) throw new Error("Usage: npm run map:import -- --bbox south,west,north,east --name name [--output data/maps/name.json]");
const bbox=bboxText.split(",").map(Number) as [number,number,number,number];
if (bbox.length!==4 || bbox.some(value=>!Number.isFinite(value))) throw new Error("Bounding box must contain four numbers");
const [south,west,north,east]=bbox;
if (south>=north || west>=east) throw new Error("Bounding box has invalid orientation");
if (north-south>0.5 || east-west>0.8) throw new Error("This Overpass importer is limited to moderate test regions; use a smaller bounding box");
const name=args.get("name") ?? `OSM ${bboxText}`;
const generatedSlug=name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "osm-map";
const slug=args.get("id") ?? generatedSlug;
const output=path.resolve(args.get("output") ?? path.join("data","maps",`${slug}.json`));
const minimumDeadEndRoadKm=Number(args.get("min-dead-end-km") ?? defaultMinimumDeadEndRoadKm);
if (!Number.isFinite(minimumDeadEndRoadKm) || minimumDeadEndRoadKm<0) throw new Error("--min-dead-end-km must be zero or greater");
const endpoints=args.get("endpoint")
  ? [args.get("endpoint")!]
  : ["https://overpass-api.de/api/interpreter","https://overpass.kumi.systems/api/interpreter"];

console.log(`Fetching OSM features for ${bboxText}…`);
console.log(`Road filter: pruning dead ends up to ${minimumDeadEndRoadKm} km`);
let overpassData:OverpassResponse|undefined;
const failures:string[]=[];
for (const endpoint of endpoints) {
  try {
    console.log(`Trying ${endpoint}`);
    const response=await fetch(endpoint,{
      method:"POST",
      headers:{"content-type":"application/x-www-form-urlencoded;charset=UTF-8","user-agent":"ReconGameMapImporter/0.1"},
      body:new URLSearchParams({data:overpassQuery(bbox)}),
      signal:AbortSignal.timeout(190_000),
    });
    if (!response.ok) { failures.push(`${endpoint}: HTTP ${response.status}`); continue; }
    overpassData=await response.json() as OverpassResponse;
    break;
  } catch (error) { failures.push(`${endpoint}: ${(error as Error).message}`); }
}
if (!overpassData) throw new Error(`Every Overpass endpoint failed:\n${failures.join("\n")}`);
const imported=convertOverpassToRoadMap(overpassData,{id:`osm-${slug}`,name,bbox,fetchedAt:new Date().toISOString(),minimumDeadEndRoadKm});
await mkdir(path.dirname(output),{recursive:true});
await writeFile(output,JSON.stringify(imported),"utf8");
console.log(`Wrote ${output}`);
console.log(`${imported.nodes.length} routing nodes, ${imported.edges.length} routing edges, ${imported.features?.length ?? 0} visual features`);
console.log(`Base ${imported.defaultBaseNodeId}; suggested camp ${imported.defaultCampNodeId}`);
