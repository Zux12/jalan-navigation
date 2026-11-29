/* Distances use the original route geometry so map colours and ETA share boundaries. */
(function(root,build){if(typeof module==='object'&&module.exports)module.exports=build();else root.JalanFlowModel=build();})(typeof window==='object'?window:globalThis,()=>{
 'use strict';
 const cache=new WeakMap();
 function hash(s){
  let a=2166136261,b=5381;
  for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b,33)^s.charCodeAt(i);}
  return 's'+[a,b].map(v=>(v>>>0).toString(16).padStart(8,'0')).join('');
 }
 function layout(route){
  if(!route?.geometry?.coordinates)return null;
  const coords=route.geometry.coordinates,saved=cache.get(route);
  if(saved?.coords===coords)return saved;
  const cells=[],edges=[],regions=new Set(),offsets=[0];
  for(let i=1;i<coords.length;i++){
   const a=coords[i-1],b=coords[i],dx=(b[0]-a[0])*111320*Math.cos((a[1]+b[1])*Math.PI/360),dy=(b[1]-a[1])*111320;
   const len=Math.hypot(dx,dy),count=Math.ceil(len/120),edge=[];
   offsets.push(offsets[i-1]+len);
   for(let j=0;j<count;j++){
    const f=(j+.5)/count,x=a[0]+(b[0]-a[0])*f,y=a[1]+(b[1]-a[1])*f;
    const region='r'+Math.floor(x*10)+'_'+Math.floor(y*10);
    const segment=hash([a[0],a[1],b[0],b[1]].map(n=>n.toFixed(5)).join(',')+'|'+j+'/'+count);
    const cell={segment,region,start:offsets[i-1]+len*j/count,end:j===count-1?offsets[i]:offsets[i-1]+len*(j+1)/count,index:i-1,order:cells.length};
    cells.push(cell);edge.push(cell);regions.add(region);
   }
   edges.push(edge);
  }
  const value={coords,cells,edges,regions:[...regions],offsets,total:offsets.at(-1)};cache.set(route,value);return value;
 }
 function locate(path,index,fraction){
  const edge=path?.edges[index];if(!edge?.length||!Number.isFinite(fraction))return null;
  const t=Math.max(0,Math.min(1,fraction)),cell=edge[Math.min(edge.length-1,Math.floor(t*edge.length))];
  return {cell,along:path.offsets[index]+t*(path.offsets[index+1]-path.offsets[index])};
 }
 // Provider section boundaries are route vertices. Every observation cell
 // lies entirely on one edge, so its provider coverage is constant.
 function priceInputs(route, sections) {
  const entries = [], cases = new Map();
  if (route?.provider !== 'tomtom') return {entries, cases};
  const coverageByEdge = new Map();
  for (const cell of sections) {
   if (!coverageByEdge.has(cell.index)) {
    const covering = (route.trafficSections || []).filter(s => s.sectionType === 'TRAFFIC' &&
     s.startPointIndex <= cell.index && s.endPointIndex > cell.index);
    let kind = ['none', 'single'][covering.length] || 'ambiguous';
    if (covering.some(s => s.simpleCategory === 'ROAD_CLOSURE')) kind = 'closed';
    coverageByEdge.set(cell.index, {kind, group: covering.length === 1 ? covering[0] : null});
   }
   const {kind, group} = coverageByEdge.get(cell.index);
   const speed = group?.effectiveSpeedInKmh, delay = group?.delayInSeconds;
   const input = [cell.type,cell.speed,cell.normal,kind,
    Number.isFinite(speed) && speed > 0 ? speed : null,
    Number.isFinite(delay) && delay >= 0 ? delay : null, route.knownTrafficDelay === 0];
   const key = JSON.stringify(input);
   cases.set(key,input);
   entries.push({cell, key, group});
  }
  return {entries, cases};
 }
 function remainingQuotedDelay(entries, prices, progress, now = Date.now()) {
  if (!Number.isFinite(progress)) return 0;
  let seconds = 0;
  const groups = new Map();
  for (const {cell, key, group} of entries) {
   const price = prices.get(key);
   if (!price || cell.expiresAt <= now || cell.end <= progress) continue;
   const value = (cell.end - Math.max(cell.start,progress)) * price.secondsPerMetre;
   if (price.includedSeconds > 0) {
    if (!groups.has(group)) groups.set(group,{seconds:0, included:price.includedSeconds});
    groups.get(group).seconds += value;
   } else seconds += value;
  }
  for (const entry of groups.values()) seconds += Math.max(0,entry.seconds-entry.included);
  return seconds;
 }
 // Preserve a geometry prefix for inexpensive regional reads. The full ID
 // binds the direction, vector road identity and grade before aggregation.
 function roadSegment(cell,road){
  if(!cell||!road||!/^vector-[a-f0-9]{1,8}$/.test(road.key)||!/^-?\d{1,2}:(surface|bridge|tunnel)$/.test(road.level))return null;
  return cell.segment.slice(0,9)+hash(cell.segment+'|'+road.key+'|'+road.level).slice(1,9);
 }
 function readRoad(path,cell,resolve){
  const i=cell.index,a=path.coords[i],b=path.coords[i+1],len=path.offsets[i+1]-path.offsets[i];
  const dx=(b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),heading=(Math.atan2(dx,b[1]-a[1])*180/Math.PI+360)%360;
  let road=null;
  for(const f of [.2,.5,.8]){
   const t=(cell.start+(cell.end-cell.start)*f-path.offsets[i])/len;
   const candidate=resolve([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],heading,8,true);
   if(!candidate||(road&&(road.key!==candidate.key||road.level!==candidate.level)))return null;
   road=candidate;
  }
  return road;
 }
 return {layout,locate,priceInputs,remainingQuotedDelay,roadSegment,readRoad};
});
