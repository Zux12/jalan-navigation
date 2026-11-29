'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const M=require('../community-flow-model'),P=require('../community-report-model');
const r=coords=>({provider:'tomtom',knownTrafficDelay:0,duration:200,geometry:{coordinates:coords}});
const route=r([[101,0],[101+1000/111320,0]]),shape=M.layout(route);
function rows(type='heavy'){return shape.cells.map(c=>({...c,type,speed:15,normal:60,expiresAt:Date.now()+300000}));}
test('directed cells share an address across routes, keep parallel roads and opposing travel separate',()=>{
 const [a,b]=route.geometry.coordinates;
 const prefix=M.layout(r([[100.999,0],a,b])).edges[1].map(c=>c.segment);
 assert.deepEqual(prefix,shape.cells.map(c=>c.segment));
 for(const other of [r([b,a]),r([[a[0],.00008],[b[0],.00008]])])assert.ok(M.layout(other).cells.every(c=>!prefix.includes(c.segment)));
 assert.ok(shape.cells.every(c=>c.end-c.start<=120));assert.equal(M.locate(shape,0,1).cell,shape.cells.at(-1));
});
test('server quotes follow route progress and expiry, subtracting a shared allowance once',()=>{
 const group={sectionType:'TRAFFIC',startPointIndex:0,endPointIndex:1,delayInSeconds:60};
 const data=M.priceInputs({...route,trafficSections:[group]},rows());
 assert.equal(data.cases.size,1);
 assert.deepEqual([...data.cases.values()][0],['heavy',15,60,'single',null,60,true]);
 const prices=new Map([...data.cases.keys()].map(k=>[k,{secondsPerMetre:0.18,includedSeconds:60}]));
 const eta=(metres,at)=>Math.round(M.remainingQuotedDelay(data.entries,prices,metres,at));
 assert.equal(eta(0),120);assert.equal(eta(500),30);assert.equal(eta(1000),0);
 assert.equal(eta(0,Date.now()+310000),0);
 assert.equal(M.remainingQuotedDelay(data.entries,new Map(),0),0);
});
test('first-trip sharing needs measured travel on a matched road, an opt-out aborts uploads and leaves area reads enabled',async()=>{
 const w=new EventTarget(),d=new EventTarget(),box=new EventTarget(),storage=new Map(),calls=[];
 d.getElementById=()=>box;
 const road={key:'vector-abba',level:'0:surface'};let active=true,resolveSignature,readerRoad=road;
 w.JalanVectorMap={getReportRoad:()=>readerRoad};w.JalanGPS={getState:()=>({active,route})};
 w.JalanRouteTraffic={freeFlowAt:()=>60};w.JalanFlowModel=M;w.JalanReportModel=P;
 const localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
 const src=fs.readFileSync(path.join(__dirname,'../passenger-community-flow.js'),'utf8');
 const setPref=on=>{box.checked=on;box.dispatchEvent(new Event('change'));};
 const next=()=>new Promise(resolve=>setImmediate(resolve));
 const crypto={getRandomValues:b=>b.fill(1),subtle:{importKey:async()=>1,sign:()=>new Promise(resolve=>{resolveSignature=()=>resolve(new Uint8Array(32));})}};
 vm.runInNewContext(src,{window:w,document:d,location:{search:'?mode=passenger'},URLSearchParams,localStorage,crypto,TextEncoder,Uint8Array,Date,Event,AbortController,setTimeout:()=>1,clearTimeout(){},setInterval(){},
  fetch:async(url,options)=>{calls.push([url,JSON.parse(options.body),options.signal]);if(url.endsWith('/eta'))return {ok:true,json:async()=>({quotes:[{secondsPerMetre:0.18,includedSeconds:0}]})};return {ok:true,json:async()=>({sections:[{segment:M.roadSegment(shape.cells[0],road),expiresAt:Date.now()+60000,type:'heavy',speed:15,normal:60}]})};}});
 const fix=(lon,age=0)=>w.dispatchEvent(new CustomEvent('jalan:gps-fix',{detail:{matched:true,gpsReliable:true,gpsAccuracy:5,gpsFixAgeMs:age,gpsPosition:[0,lon],heading:90,speedMps:5,speedLimitIndex:0}}));
 assert.equal(box.checked,true);fix(101);assert.equal(calls.length,0);
 w.dispatchEvent(new Event('jalan:journey-start'));await next();
 assert.equal(w.JalanCommunityFlow.sections(route).length,1);assert.ok(w.JalanCommunityFlow.eta(route,0)>0);
 fix(101,5000);fix(101.0002,1000);await next();assert.ok(resolveSignature);
 setPref(false);resolveSignature();await next();assert.equal(calls.filter(([u])=>u.endsWith('observe')).length,0);
 w.dispatchEvent(new Event('jalan:journey-stop'));w.dispatchEvent(new Event('jalan:journey-start'));await next();
 assert.equal(box.checked,false);assert.ok(calls.filter(([u])=>u.endsWith('read')).length>=2);
 for(const other of [null,{...road,level:'1:bridge'},{...road,level:'-1:tunnel'}]){
  readerRoad=other;w.dispatchEvent(new Event('jalan:journey-stop'));w.dispatchEvent(new Event('jalan:journey-start'));await next();
  assert.equal(w.JalanCommunityFlow.sections(route).length,0);assert.equal(w.JalanCommunityFlow.eta(route,0),0);
 }
 readerRoad=road;setPref(true);fix(101,5000);fix(101.0002,1000);await next();resolveSignature();await next();
 const obs=calls.find(([u])=>u.endsWith('observe'));assert.ok(obs);assert.deepEqual(Object.keys(obs[1]).sort(),['driver','normal','passAgeMs','region','road','segment','speed']);
 assert.equal(obs[1].speed,18);active=false;w.dispatchEvent(new Event('jalan:journey-stop'));fix(101.0004);
});
test('coincident surface, bridge and tunnel cells have distinct identities; ambiguous grade cannot affect ETA',()=>{
 const cell=shape.cells[0],surface={key:'vector-abba',level:'0:surface'};
 const bridge={...surface,level:'1:bridge'},tunnel={...surface,level:'-1:tunnel'};
 const ids=[surface,bridge,tunnel].map(road=>M.roadSegment(cell,road));assert.equal(new Set(ids).size,3);
 assert.equal(M.roadSegment(cell,null),null);
 assert.equal(M.readRoad(shape,cell,()=>null),null);
 let n=0;assert.equal(M.readRoad(shape,cell,()=>++n===2?bridge:surface),null);
 assert.equal(M.roadSegment(cell,M.readRoad(shape,cell,()=>bridge)),ids[1]);
});
