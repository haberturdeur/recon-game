import {readFile} from "node:fs/promises";
import {generateOrganicMap} from "../../domain/organic-map.js";
import type {RoadMap} from "../../domain/types.js";

const defaultPath="data/maps/candidate-1.json";

export async function loadTargetMap():Promise<{map:RoadMap;source:string}> {
  const configured=process.env.RECON_TARGET_MAP;
  const path=configured??defaultPath;
  try {
    return {map:JSON.parse(await readFile(path,"utf8")) as RoadMap,source:path};
  } catch (error) {
    if (configured||(error as NodeJS.ErrnoException).code!=="ENOENT") throw error;
  }

  // The original candidate was a generated runtime artifact and was not
  // committed. These explicit settings reproduce its documented scale: forty
  // POIs (39 non-base camp candidates) over roughly 200 km.
  return {
    map:generateOrganicMap({
      seed:"candidate-1",id:"prototype-candidate-1",name:"Reproducible 200 km candidate",
      widthKm:200,heightKm:200,gridSize:151,poiCount:40,
      centerDensityBias:2.2,thirdConnectionRatio:.35,loopRatio:.32,
      lakeCount:3,mountainCount:5,forestCount:11,roadReuse:.38,forestCost:1.65,
    }),
    source:"generated fallback: candidate-1 / 200 km / 40 POIs",
  };
}
