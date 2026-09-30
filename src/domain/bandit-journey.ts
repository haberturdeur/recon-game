import { edgeDistance } from "./graph.js";
import type { BanditJourney, RoadMap, TrajectorySegment } from "./types.js";

export type CompactBanditJourney=Omit<BanditJourney,"segments">&{segments?:TrajectorySegment[]};

export function compactBanditJourney(journey:BanditJourney):CompactBanditJourney {
  const {segments:_,...compact}=journey;
  return compact;
}

export function banditTravelCondition(journey:BanditJourney,minute:number):"fresh"|"weary"|undefined {
  const segmentIndex=journey.segments.findIndex(segment=>minute>=segment.startMinute&&minute<=segment.endMinute);
  const pauseIndex=journey.segments.findIndex(segment=>segment.mode==="pause");
  if (segmentIndex<0||pauseIndex<0||journey.segments[segmentIndex]?.mode!=="travel") return undefined;
  return segmentIndex<pauseIndex?"fresh":"weary";
}

export function expandBanditJourney(
  journey:CompactBanditJourney,
  map:RoadMap,
  speedKmPerHour:number,
  pauseMinutes:number,
):BanditJourney {
  if (journey.segments) return structuredClone(journey as BanditJourney);
  const destinationIndex=journey.routeNodeIds.indexOf(journey.destinationNodeId);
  if (destinationIndex<0) throw new Error("Bandit route does not contain its destination");
  const travel=(nodeIds:string[],startMinute:number):TrajectorySegment[]=>{
    const segments:TrajectorySegment[]=[]; let cursor=startMinute;
    for (let index=1;index<nodeIds.length;index++) {
      const fromNodeId=nodeIds[index-1]!; const toNodeId=nodeIds[index]!;
      const duration=edgeDistance(map,fromNodeId,toNodeId)/speedKmPerHour*60;
      segments.push({fromNodeId,toNodeId,startMinute:cursor,endMinute:cursor+duration,mode:"travel"}); cursor+=duration;
    }
    return segments;
  };
  const outbound=journey.routeNodeIds.slice(0,destinationIndex+1);
  const inbound=journey.routeNodeIds.slice(destinationIndex);
  const segments=travel(outbound,journey.startsAtMinute);
  const arrival=segments.at(-1)?.endMinute??journey.startsAtMinute;
  segments.push({fromNodeId:journey.destinationNodeId,toNodeId:journey.destinationNodeId,startMinute:arrival,endMinute:arrival+pauseMinutes,mode:"pause"});
  segments.push(...travel(inbound,arrival+pauseMinutes));
  return {...structuredClone(journey),segments,endsAtMinute:segments.at(-1)?.endMinute??journey.startsAtMinute};
}
