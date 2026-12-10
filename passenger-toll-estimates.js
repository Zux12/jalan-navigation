// Price the gates crossed by each alternative in driving order, in integer sen.
(() => {
 'use strict';
 const metres=111320, tolerance=32, cellSize=0.05;
 const cell=value=>Math.floor(value/cellSize);
 function makeIndex(data){
   if(!Array.isArray(data.rates)||!Array.isArray(data.plazas)||data.plazas.length!==data.rates.length)
     throw Error('Invalid toll catalogue');
   const grid=new Map();
   for(const gate of data.gates){
     const key=cell(gate[0])+','+cell(gate[1]);
     if(!grid.has(key))grid.set(key,[]);
     grid.get(key).push(gate);
   }
   return {grid,rates:data.rates,plazas:data.plazas};
 }
 // At stacked expressways the heading and position alone can fit both roads.
 const roadsByNetwork={
   PLUS:['E1','E2','E6','E3'],LPT:['E8'],LEKAS:['E21'],SDE:['E22'],WEST:['E26','E32'],EKVE:['E27'],
   MEX:['E20'],LDP:['E11'],AKLEH:['E12'],GCE:['E35'],LKSA:['E13'],SILK:['E18'],KESAS:['E5'],
   SPRINT:['E23'],DUKE:['E33'],BESRAYA:['E9'],DASH:['E31'],SUKE:['E19'],SPE:['E39'],
   NPE:['E10'],GRANDSAGA:['E7'],KLK:['E8'],SPDH:['E29'],BKE:['E15'],SMART:['E38'],LATAR:['E25'],LINK2:['E3']
 };
 function sectionHits(coords,start,end,grid){
   const hits=[];
   let along=0;
   // Project onto line segments: different providers use different road vertices.
   for(let i=start;i<end;i++){
     const [x,y]=coords[i],[x2,y2]=coords[i+1];
     if(![x,y,x2,y2].every(Number.isFinite))return null;
     const sx=metres*Math.cos(y*Math.PI/180);
     const dx=(x2-x)*sx,dy=(y2-y)*metres,length=Math.hypot(dx,dy);
     if(!length)continue;
     // A discontinuity cannot prove which side of a plaza a route drove on.
     if(length>5000||x<99||x>105||y<1||y>7)return null;
     const course=Math.atan2(dx,dy)*180/Math.PI;
     const padX=tolerance/sx,padY=tolerance/metres;
     for(let col=cell(Math.min(x,x2)-padX);col<=cell(Math.max(x,x2)+padX);col++){
       for(let row=cell(Math.min(y,y2)-padY);row<=cell(Math.max(y,y2)+padY);row++){
         for(const [lon,lat,headings,id] of grid.get(col+','+row)||[]){
           const gx=(lon-x)*sx,gy=(lat-y)*metres;
           const t=(gx*dx+gy*dy)/(length*length);
           if(t<0||t>1||Math.hypot(gx-t*dx,gy-t*dy)>tolerance)continue;
           if(!headings.some(h=>Math.abs((course-h+540)%360-180)<=40))continue;
           hits.push({id,segment:i,along:along+t*length});
         }
       }
     }
     along+=length;
   }
   return hits.sort((a,b)=>a.along-b.along);
 }
 function estimate(route,index){
   const coords=route.geometry?.coordinates;
   if(route.tolls!==true||!coords||!route.tollRanges?.length)return null;
   const guidance=(route.roadGuidance||[]).filter(step=>Number.isInteger(step.pointIndex));
   let total=0;
   const ranges=[];
   for(const [a,b] of [...route.tollRanges].sort((left,right)=>left[0]-right[0])){
     if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||a>=b||b>=coords.length)return null;
     const previous=ranges.at(-1);
     if(previous&&a<=previous[1])previous[1]=Math.max(previous[1],b);
     else ranges.push([a,b]);
   }
   for(const [start,end] of ranges){
     const hits=sectionHits(coords,start,end,index.grid);
     if(!hits?.length)return null;
     let last=null,entry=null,stepIndex=0;
     const accountedRoads=new Set();
     const usedRoads=new Set();
     for(const step of guidance){
       if(step.pointIndex<start||step.pointIndex>=end)continue;
       for(const ref of step.roadNumbers||[])if(/^E\d+$/.test(ref))usedRoads.add(ref);
     }
     for(const hit of hits){
       while(stepIndex+1<guidance.length&&guidance[stepIndex+1].pointIndex<=hit.segment)stepIndex++;
       const step=guidance[stepIndex],next=guidance[stepIndex+1];
       // An approach may still carry the previous road's number until the merge.
       const local=step?.pointIndex>=start&&step.pointIndex<=hit.segment?step:
         next?.pointIndex<=end?next:step;
       const localRoads=(local?.roadNumbers||[]).filter(ref=>/^E\d+$/.test(ref));
       const network=index.plazas[hit.id].split('/')[0],roads=roadsByNetwork[network];
       // Closed-system booths are often on ramps signed for the connecting road.
       // Fixed-price gantries on parallel decks require their own road number.
       const fixed=Number.isInteger(index.rates[hit.id]);
       if(fixed&&localRoads.length&&!localRoads.some(ref=>roads?.includes(ref)))continue;
       if(network==='SPE'&&!localRoads.length)return null;
       // Several tagged lanes or adjacent geometry segments can name the same crossing.
       if(last&&hit.id===last.id&&hit.along-last.along<180)continue;
       if(last&&hit.id!==last.id&&hit.along-last.along<40)return null;
       const fare=index.rates[hit.id];
       if(fare==null)return null;
       if(Number.isInteger(fare)){
         if(entry!==null||fare<=0)return null;
         total+=fare;
       }else if(entry===null)entry=hit.id;
       else{
         const pair=index.rates[entry][hit.id];
         if(!Number.isInteger(pair)||pair<=0||entry===hit.id)return null;
         total+=pair;
         entry=null;
       }
       for(const ref of roads||[])accountedRoads.add(ref);
       last=hit;
     }
     if(!last||entry!==null||[...usedRoads].some(ref=>!accountedRoads.has(ref)))return null;
   }
   return total>0?total:null;
 }
 const estimates=new WeakMap();
 let indexPromise,retryAt=0;
 async function quote(route){
   if(route.tolls!==true||!route.tollRanges?.length)return null;
   if(estimates.has(route))return estimates.get(route);
   if(Date.now()<retryAt)return null;
   if(!indexPromise){
     indexPromise=fetch('data/my-class1-tolls.json?v=1').then(response=>{
       if(!response.ok)throw Error('Toll data unavailable');
       return response.json();
     }).then(makeIndex).catch(()=>{
       indexPromise=null;retryAt=Date.now()+30000;return null;
     });
   }
   const index=await indexPromise;
   if(!index)return null;
   if(!estimates.has(route))estimates.set(route,estimate(route,index));
   return estimates.get(route);
 }
 const api={makeIndex,estimate,quote};
 if(typeof module==='object'&&module.exports)module.exports=api;
 else window.JalanTollEstimates=api;
})();
