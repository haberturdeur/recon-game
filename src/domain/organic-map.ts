import { shortestDistances } from "./graph.js";
import type { MapFeature, Point, RoadEdge, RoadMap, RoadNode } from "./types.js";

export interface OrganicMapOptions {
  seed:string; id?:string; name?:string; widthKm?:number; heightKm?:number;
  gridSize?:number; poiCount?:number; loopRatio?:number; lakeCount?:number;
  mountainCount?:number; forestCount?:number; roadReuse?:number; forestCost?:number;
  centerDensityBias?:number;
}

type TerrainKind="water"|"mountain"|"forest";
interface TerrainBlob { feature:MapFeature; kind:TerrainKind; center:Point; radiusX:number; radiusY:number; rotation:number; }
interface GridCell extends Point { index:number; column:number; row:number; blocked:boolean; forest:boolean; localCost:number; }
interface PoiConnection { a:number; b:number; distanceKm:number; }

const defaults={widthKm:200,heightKm:200,gridSize:61,poiCount:40,loopRatio:.32,lakeCount:3,mountainCount:5,forestCount:11,roadReuse:.38,forestCost:1.65,centerDensityBias:2.2};

function seedNumber(seed:string):number {
  let value=2_166_136_261;
  for (const character of seed) { value^=character.charCodeAt(0); value=Math.imul(value,16_777_619); }
  return value>>>0;
}
function randomGenerator(seed:string):()=>number {
  let value=seedNumber(seed);
  return ()=>{ value+=0x6d2b79f5; let mixed=value; mixed=Math.imul(mixed^mixed>>>15,mixed|1); mixed^=mixed+Math.imul(mixed^mixed>>>7,mixed|61); return ((mixed^mixed>>>14)>>>0)/4_294_967_296; };
}
function between(random:()=>number,minimum:number,maximum:number):number { return minimum+(maximum-minimum)*random(); }
function distance(a:Point,b:Point):number { return Math.hypot(b.x-a.x,b.y-a.y); }
function gridEdgeKey(a:number,b:number):string { return a<b?`${a}:${b}`:`${b}:${a}`; }
function orientation(a:Point,b:Point,c:Point):number { return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x); }
function segmentsCross(a:Point,b:Point,c:Point,d:Point):boolean { return orientation(a,b,c)*orientation(a,b,d)<-1e-8&&orientation(c,d,a)*orientation(c,d,b)<-1e-8; }
function polylinesCross(first:Point[],second:Point[]):boolean { return first.slice(1).some((point,index)=>second.slice(1).some((other,otherIndex)=>segmentsCross(first[index]!,point,second[otherIndex]!,other))); }
function pointInPolygon(point:Point,polygon:Point[]):boolean { let inside=false; for (let index=0,previous=polygon.length-1;index<polygon.length;previous=index,index+=1) { const a=polygon[index]!; const b=polygon[previous]!; if ((a.y>point.y)!==(b.y>point.y)&&point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x) inside=!inside; } return inside; }

function blobContains(blob:TerrainBlob,point:Point,padding=1):boolean {
  const cosine=Math.cos(-blob.rotation); const sine=Math.sin(-blob.rotation);
  const x=(point.x-blob.center.x)*cosine-(point.y-blob.center.y)*sine;
  const y=(point.x-blob.center.x)*sine+(point.y-blob.center.y)*cosine;
  return (x/(blob.radiusX*padding))**2+(y/(blob.radiusY*padding))**2<=1;
}

function terrainBlobs(random:()=>number,kind:TerrainKind,count:number,width:number,height:number):TerrainBlob[] {
  const blobs:TerrainBlob[]=[];
  const minimumRadius=kind==="forest"?10:kind==="mountain"?12:8;
  const maximumRadius=kind==="forest"?24:kind==="mountain"?22:16;
  while (blobs.length<count) {
    const radiusX=between(random,minimumRadius,maximumRadius); const radiusY=radiusX*between(random,.55,.95);
    const center={x:between(random,-width*.42,width*.42),y:between(random,-height*.42,height*.42)};
    if (kind!=="forest"&&distance(center,{x:0,y:0})<Math.max(radiusX,radiusY)+15) continue;
    const rotation=between(random,0,Math.PI);
    const points=Array.from({length:14},(_,index)=>{
      const angle=Math.PI*2*index/14; const variation=between(random,.82,1.12);
      const localX=Math.cos(angle)*radiusX*variation; const localY=Math.sin(angle)*radiusY*variation;
      return {x:center.x+localX*Math.cos(rotation)-localY*Math.sin(rotation),y:center.y+localX*Math.sin(rotation)+localY*Math.cos(rotation)};
    });
    points.push({...points[0]!});
    blobs.push({kind,center,radiusX,radiusY,rotation,feature:{id:`${kind}-${blobs.length+1}`,kind,points,closed:true,detail:"minor"}});
  }
  return blobs;
}

function buildGrid(size:number,width:number,height:number,blockedBlobs:TerrainBlob[],forests:TerrainBlob[],random:()=>number):GridCell[] {
  const phaseA=between(random,0,Math.PI*2); const phaseB=between(random,0,Math.PI*2); const phaseC=between(random,0,Math.PI*2);
  return Array.from({length:size*size},(_,index)=>{
    const column=index%size; const row=Math.floor(index/size);
    const point={x:-width/2+column*width/(size-1),y:-height/2+row*height/(size-1)};
    const field=(Math.sin(column*.41+phaseA)+Math.cos(row*.37+phaseB)+Math.sin((column+row)*.19+phaseC))/3;
    return {...point,index,column,row,blocked:blockedBlobs.some(blob=>blobContains(blob,point,1.15)||pointInPolygon(point,blob.feature.points)),forest:forests.some(blob=>blobContains(blob,point)),localCost:1+field*.28};
  });
}

function gridNeighbors(cell:GridCell,cells:GridCell[],size:number,blockedBlobs:TerrainBlob[]):GridCell[] {
  const result:GridCell[]=[];
  for (let rowOffset=-1;rowOffset<=1;rowOffset+=1) for (let columnOffset=-1;columnOffset<=1;columnOffset+=1) {
    if (rowOffset===0&&columnOffset===0) continue;
    const row=cell.row+rowOffset; const column=cell.column+columnOffset;
    if (row<0||column<0||row>=size||column>=size) continue;
    const neighbor=cells[row*size+column]!; if (neighbor.blocked) continue;
    if (rowOffset!==0&&columnOffset!==0&&(cells[cell.row*size+column]!.blocked||cells[row*size+cell.column]!.blocked)) continue;
    const clipsObstacle=Array.from({length:7},(_,sample)=>({x:cell.x+(neighbor.x-cell.x)*sample/6,y:cell.y+(neighbor.y-cell.y)*sample/6})).some(point=>blockedBlobs.some(blob=>blobContains(blob,point,1.15)||pointInPolygon(point,blob.feature.points)));
    if (clipsObstacle) continue;
    result.push(neighbor);
  }
  return result;
}

class MinHeap {
  private values:Array<{index:number;score:number}>=[];
  push(value:{index:number;score:number}) { this.values.push(value); let index=this.values.length-1; while (index>0) { const parent=Math.floor((index-1)/2); if (this.values[parent]!.score<=value.score) break; this.values[index]=this.values[parent]!; index=parent; } this.values[index]=value; }
  pop() { const first=this.values[0]; const last=this.values.pop(); if (!first||!last||this.values.length===0) return first; let index=0; while (true) { const left=index*2+1; const right=left+1; if (left>=this.values.length) break; const child=right<this.values.length&&this.values[right]!.score<this.values[left]!.score?right:left; if (last.score<=this.values[child]!.score) break; this.values[index]=this.values[child]!; index=child; } this.values[index]=last; return first; }
  get size() { return this.values.length; }
}

function findGridPath(cells:GridCell[],size:number,start:number,end:number,blockedBlobs:TerrainBlob[],roadUse:Map<string,number>,forestCost:number,reuse:number):number[] {
  const distances=new Float64Array(cells.length); distances.fill(Infinity); distances[start]=0;
  const previous=new Int32Array(cells.length); previous.fill(-1); const heap=new MinHeap(); heap.push({index:start,score:0});
  while (heap.size>0) {
    const current=heap.pop()!; const cell=cells[current.index]!;
    const expected=distances[current.index]!+distance(cell,cells[end]!)*Math.min(reuse,1)*.72;
    if (current.score>expected+1e-8) continue; if (current.index===end) break;
    for (const neighbor of gridNeighbors(cell,cells,size,blockedBlobs)) {
      const used=roadUse.has(gridEdgeKey(cell.index,neighbor.index));
      const travel=distance(cell,neighbor)*neighbor.localCost*(neighbor.forest?forestCost:1)*(used?reuse:1);
      const candidate=distances[current.index]!+travel; if (candidate>=distances[neighbor.index]!) continue;
      distances[neighbor.index]=candidate; previous[neighbor.index]=current.index;
      heap.push({index:neighbor.index,score:candidate+distance(neighbor,cells[end]!)*Math.min(reuse,1)*.72});
    }
  }
  if (!Number.isFinite(distances[end]!)) throw new Error("Terrain separates POIs with no possible road");
  const path=[end]; while (path[0]!==start) { const parent=previous[path[0]!]!; if (parent<0) throw new Error("Incomplete terrain route"); path.unshift(parent); }
  return path;
}

function selectPois(random:()=>number,cells:GridCell[],size:number,count:number,width:number,height:number,centerDensityBias:number):number[] {
  const center=Math.floor(size/2)*size+Math.floor(size/2); cells[center]!.blocked=false;
  const selected=[center]; const candidates=cells.filter(cell=>!cell.blocked&&cell.column>3&&cell.row>3&&cell.column<size-4&&cell.row<size-4);
  while (selected.length<count) {
    let best=-1; let bestScore=-Infinity;
    for (let attempt=0;attempt<120;attempt+=1) {
      const candidate=candidates[Math.floor(random()*candidates.length)]!; if (selected.includes(candidate.index)) continue;
      const nearest=Math.min(...selected.map(index=>distance(candidate,cells[index]!)));
      const radialDistance=Math.min(1,Math.hypot(candidate.x/(width/2),candidate.y/(height/2))/Math.SQRT2);
      const localSpacing=1+centerDensityBias*radialDistance**1.7;
      const score=nearest/localSpacing*(candidate.forest?.82:1)*between(random,.92,1.08);
      if (score>bestScore) { best=candidate.index; bestScore=score; }
    }
    if (best<0) throw new Error("Unable to place requested POIs"); selected.push(best);
  }
  return selected;
}

function primaryConnections(pois:number[],cells:GridCell[]):PoiConnection[] {
  const connected=new Set<number>([0]); const result:PoiConnection[]=[];
  while (connected.size<pois.length) {
    let best:PoiConnection|undefined;
    for (const a of connected) for (let b=0;b<pois.length;b+=1) {
      if (connected.has(b)) continue; const distanceKm=distance(cells[pois[a]!]!,cells[pois[b]!]!);
      if (!best||distanceKm<best.distanceKm) best={a,b,distanceKm};
    }
    result.push(best!); connected.add(best!.b);
  }
  return result;
}

function addPath(path:number[],roadUse:Map<string,number>,roadNeighbors:Map<number,Set<number>>):number {
  let newEdges=0;
  for (let index=1;index<path.length;index+=1) {
    const a=path[index-1]!; const b=path[index]!; const key=gridEdgeKey(a,b); if (!roadUse.has(key)) newEdges+=1;
    roadUse.set(key,(roadUse.get(key)??0)+1); if (!roadNeighbors.has(a)) roadNeighbors.set(a,new Set()); if (!roadNeighbors.has(b)) roadNeighbors.set(b,new Set());
    roadNeighbors.get(a)!.add(b); roadNeighbors.get(b)!.add(a);
  }
  return newEdges;
}

function roadDistance(start:number,end:number,cells:GridCell[],neighbors:Map<number,Set<number>>):number {
  const distances=new Map<number,number>([[start,0]]); const queue=[start];
  while (queue.length>0) {
    queue.sort((a,b)=>distances.get(a)!-distances.get(b)!); const current=queue.shift()!; if (current===end) return distances.get(current)!;
    for (const neighbor of neighbors.get(current)??[]) { const candidate=distances.get(current)!+distance(cells[current]!,cells[neighbor]!); if (candidate>=(distances.get(neighbor)??Infinity)) continue; distances.set(neighbor,candidate); queue.push(neighbor); }
  }
  return Infinity;
}

function extractChains(retained:Set<number>,neighbors:Map<number,Set<number>>):number[][] {
  const visited=new Set<string>(); const chains:number[][]=[];
  for (const start of retained) for (const first of neighbors.get(start)??[]) {
    if (visited.has(gridEdgeKey(start,first))) continue;
    const chain=[start]; let previous=start; let current=first; visited.add(gridEdgeKey(start,first));
    while (!retained.has(current)) { chain.push(current); const next=[...(neighbors.get(current)??[])].find(index=>index!==previous); if (next===undefined) break; visited.add(gridEdgeKey(current,next)); previous=current; current=next; }
    chain.push(current); chains.push(chain);
  }
  return chains;
}

function splitParallelChains(retained:Set<number>,neighbors:Map<number,Set<number>>):number[][] {
  while (true) {
    const chains=extractChains(retained,neighbors); const seen=new Set<string>(); let changed=false;
    for (const chain of chains) { const key=gridEdgeKey(chain[0]!,chain.at(-1)!); if (chain[0]!==chain.at(-1)&&!seen.has(key)) { seen.add(key); continue; } const midpoint=chain[Math.floor(chain.length/2)]!; if (!retained.has(midpoint)) { retained.add(midpoint); changed=true; } }
    if (!changed) return chains;
  }
}

function smoothPath(points:Point[],blocked:TerrainBlob[]):Point[] {
  if (points.length<3) return points;
  const chaikin=(input:Point[])=>{ const output:Point[]=[input[0]!]; for (let index=1;index<input.length;index+=1) { const previous=input[index-1]!; const current=input[index]!; output.push({x:previous.x*.75+current.x*.25,y:previous.y*.75+current.y*.25}); output.push({x:previous.x*.25+current.x*.75,y:previous.y*.25+current.y*.75}); } output.push(input.at(-1)!); return output; };
  const smoothed=chaikin(chaikin(points));
  const hitsBlocked=smoothed.slice(1).some((point,index)=>{ const from=smoothed[index]!; return Array.from({length:7},(_,sample)=>({x:from.x+(point.x-from.x)*sample/6,y:from.y+(point.y-from.y)*sample/6})).some(sample=>blocked.some(blob=>blobContains(blob,sample)||pointInPolygon(sample,blob.feature.points))); });
  return hitsBlocked?points:smoothed;
}

function meanderPath(points:Point[],amplitude:number,phase:number,bias:number):Point[] {
  if (points.length<3) return points;
  return points.map((point,index)=>{
    if (index===0||index===points.length-1) return point;
    const progress=index/(points.length-1); const previous=points[index-1]!; const next=points[index+1]!;
    const tangentLength=Math.hypot(next.x-previous.x,next.y-previous.y)||1;
    const normal={x:-(next.y-previous.y)/tangentLength,y:(next.x-previous.x)/tangentLength};
    const offset=amplitude*Math.sin(Math.PI*progress)*(.62*Math.sin(progress*Math.PI*2+phase)+bias);
    return {x:point.x+normal.x*offset,y:point.y+normal.y*offset};
  });
}

function pathHitsBlocked(points:Point[],blocked:TerrainBlob[]):boolean {
  return points.slice(1).some((point,index)=>{ const from=points[index]!; return Array.from({length:9},(_,sample)=>({x:from.x+(point.x-from.x)*sample/8,y:from.y+(point.y-from.y)*sample/8})).some(sample=>blocked.some(blob=>blobContains(blob,sample)||pointInPolygon(sample,blob.feature.points))); });
}

export function generateOrganicMap(options:OrganicMapOptions):RoadMap {
  const width=options.widthKm??defaults.widthKm; const height=options.heightKm??defaults.heightKm; const size=options.gridSize??defaults.gridSize; const poiCount=options.poiCount??defaults.poiCount;
  const loopRatio=options.loopRatio??defaults.loopRatio; const lakeCount=options.lakeCount??defaults.lakeCount; const mountainCount=options.mountainCount??defaults.mountainCount;
  const forestCount=options.forestCount??defaults.forestCount; const roadReuse=options.roadReuse??defaults.roadReuse; const forestCost=options.forestCost??defaults.forestCost; const centerDensityBias=options.centerDensityBias??defaults.centerDensityBias;
  if (width<20||height<20) throw new Error("Organic map dimensions must be at least 20 km");
  if (!Number.isInteger(size)||size<15||size>101||size%2===0) throw new Error("Organic map grid size must be an odd integer from 15 to 101");
  if (!Number.isInteger(poiCount)||poiCount<6||poiCount>Math.floor(size*size/10)) throw new Error("Organic map POI count is outside the supported range");
  if (loopRatio<0||loopRatio>1||roadReuse<=0||roadReuse>1||forestCost<1||centerDensityBias<0||centerDensityBias>6) throw new Error("Organic map routing parameters are invalid");

  const random=randomGenerator(options.seed); const lakes=terrainBlobs(random,"water",lakeCount,width,height); const mountains=terrainBlobs(random,"mountain",mountainCount,width,height); const forests=terrainBlobs(random,"forest",forestCount,width,height);
  const blocked=[...lakes,...mountains]; const cells=buildGrid(size,width,height,blocked,forests,random); const pois=selectPois(random,cells,size,poiCount,width,height,centerDensityBias);
  const roadUse=new Map<string,number>(); const roadNeighbors=new Map<number,Set<number>>(); const primary=primaryConnections(pois,cells);
  for (const connection of primary) addPath(findGridPath(cells,size,pois[connection.a]!,pois[connection.b]!,blocked,roadUse,forestCost,roadReuse),roadUse,roadNeighbors);

  const primaryKeys=new Set(primary.map(connection=>gridEdgeKey(connection.a,connection.b))); const loopCandidates:PoiConnection[]=[];
  for (let a=0;a<pois.length;a+=1) for (let b=a+1;b<pois.length;b+=1) { if (primaryKeys.has(gridEdgeKey(a,b))) continue; const direct=distance(cells[pois[a]!]!,cells[pois[b]!]!); const current=roadDistance(pois[a]!,pois[b]!,cells,roadNeighbors); loopCandidates.push({a,b,distanceKm:current/direct*between(random,.9,1.1)}); }
  loopCandidates.sort((a,b)=>b.distanceKm-a.distanceKm); let addedLoops=0;
  for (const connection of loopCandidates) { if (addedLoops>=Math.round(poiCount*loopRatio)) break; const path=findGridPath(cells,size,pois[connection.a]!,pois[connection.b]!,blocked,roadUse,forestCost,Math.max(roadReuse,.72)); if (addPath(path,roadUse,roadNeighbors)>0) addedLoops+=1; }

  const poiSet=new Set(pois); const retained=new Set([...roadNeighbors].filter(([index,adjacent])=>adjacent.size!==2||poiSet.has(index)).map(([index])=>index)); const chains=splitParallelChains(retained,roadNeighbors);
  const nodeIds=new Map<number,string>(); pois.forEach((cellIndex,index)=>nodeIds.set(cellIndex,`P${String(index+1).padStart(3,"0")}`));
  [...retained].filter(index=>!nodeIds.has(index)).sort((a,b)=>a-b).forEach((cellIndex,index)=>nodeIds.set(cellIndex,`J${String(index+1).padStart(3,"0")}`));
  const nodes:RoadNode[]=[...nodeIds].map(([cellIndex,id])=>({id,x:cells[cellIndex]!.x,y:cells[cellIndex]!.y,kind:poiSet.has(cellIndex)?"poi":"junction"}));
  const edges:RoadEdge[]=[]; const roadFeatures:MapFeature[]=[];
  const chainUsage=chains.map(chain=>Math.max(...chain.slice(1).map((cellIndex,cellOffset)=>roadUse.get(gridEdgeKey(chain[cellOffset]!,cellIndex))??1)));
  const majorChains=new Set(chainUsage.map((usage,index)=>({usage,index})).filter(item=>item.usage>=2).sort((a,b)=>b.usage-a.usage||a.index-b.index).slice(0,Math.round(chains.length*.2)).map(item=>item.index));
  const cellSize=Math.max(width,height)/(size-1);
  chains.forEach((chain,index)=>{
    const raw=chain.map(cellIndex=>({x:cells[cellIndex]!.x,y:cells[cellIndex]!.y}));
    const smoothed=smoothPath(raw,blocked); const phase=between(random,0,Math.PI*2); const bias=between(random,-.7,.7);
    const rawDistance=raw.slice(1).reduce((sum,point,pointIndex)=>sum+distance(raw[pointIndex]!,point),0);
    const maximumAmplitude=Math.min(cellSize*1.6,rawDistance*.12);
    let geometry=smoothed;
    for (let attempt=0;attempt<6;attempt+=1) {
      const candidate=meanderPath(smoothed,maximumAmplitude*(1-attempt/6),phase,bias);
      const crosses=roadFeatures.some((feature,featureIndex)=>{ const previous=edges[featureIndex]!; if ([previous.a,previous.b].includes(nodeIds.get(chain[0]!)!)||[previous.a,previous.b].includes(nodeIds.get(chain.at(-1)!)!)) return false; return polylinesCross(candidate,feature.points); });
      if (!pathHitsBlocked(candidate,blocked)&&!crosses) { geometry=candidate; break; }
    }
    const distanceKm=geometry.slice(1).reduce((sum,point,pointIndex)=>sum+distance(geometry[pointIndex]!,point),0);
    const edge={a:nodeIds.get(chain[0]!)!,b:nodeIds.get(chain.at(-1)!)!,distanceKm,geometry};
    edges.push(edge);
    roadFeatures.push({id:`road-${index+1}`,kind:"road",points:geometry,closed:false,detail:majorChains.has(index)?"major":"minor"});
  });

  const map:RoadMap={id:options.id??`organic-${options.seed.replace(/[^a-z0-9]+/gi,"-").toLowerCase()}`,name:options.name??"Generovaná krajina",nodes,edges,defaultBaseNodeId:"P001",gridCellKm:10,features:[...forests.map(blob=>blob.feature),...mountains.map(blob=>blob.feature),...lakes.map(blob=>blob.feature),...roadFeatures]};
  const routeDistances=shortestDistances(map,map.defaultBaseNodeId); const campPois=nodes.filter(node=>node.kind==="poi"&&node.id!==map.defaultBaseNodeId).sort((a,b)=>(routeDistances.get(a.id)??0)-(routeDistances.get(b.id)??0)); map.defaultCampNodeId=campPois[Math.floor(campPois.length*.78)]!.id;
  return map;
}
