import { mkdir,writeFile } from "node:fs/promises";
import path from "node:path";
import { generateOrganicMap } from "../domain/organic-map.js";

function argumentsMap(values:string[]):Map<string,string> {
  const result=new Map<string,string>();
  for (let index=0;index<values.length;index+=1) {
    const key=values[index]!;
    if (!key.startsWith("--")) continue;
    const value=values[index+1];
    if (!value||value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    result.set(key.slice(2),value); index+=1;
  }
  return result;
}

const args=argumentsMap(process.argv.slice(2));
const seed=args.get("seed") ?? "organic-demo";
const generatedSlug=seed.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "organic-map";
const slug=args.get("id") ?? generatedSlug;
const numberArgument=(name:string,fallback:number)=>Number(args.get(name) ?? fallback);
const map=generateOrganicMap({
  seed,
  id:`organic-${slug}`,
  name:args.get("name") ?? "Generovaná krajina",
  widthKm:numberArgument("width",400),
  heightKm:numberArgument("height",400),
  gridSize:numberArgument("grid",301),
  poiCount:numberArgument("pois",500),
  centerDensityBias:numberArgument("center-density-bias",2.2),
  thirdConnectionRatio:numberArgument("third-connection-ratio",0.35),
  loopRatio:numberArgument("loop-ratio",0.32),
  lakeCount:numberArgument("lakes",3),
  mountainCount:numberArgument("mountains",5),
  forestCount:numberArgument("forests",11),
  roadReuse:numberArgument("road-reuse",0.38),
  forestCost:numberArgument("forest-cost",1.65),
});
const output=path.resolve(args.get("output") ?? path.join("data","maps",`${slug}.json`));
await mkdir(path.dirname(output),{recursive:true});
await writeFile(output,JSON.stringify(map),"utf8");
console.log(`Wrote ${output}`);
console.log(`${map.nodes.length} placeable nodes (${map.nodes.filter(node=>node.kind==="poi").length} POIs), ${map.edges.length} roads, ${map.features?.length ?? 0} visual features`);
console.log(`Base ${map.defaultBaseNodeId}; suggested camp ${map.defaultCampNodeId}`);
