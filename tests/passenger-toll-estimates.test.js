'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {makeIndex,estimate}=require('../passenger-toll-estimates.js');
const data=require('../data/my-class1-tolls.json');

const gates=[[101.001,3,[90],0],[101.002,3,[90],1],[101.003,3,[90],2],[101.004,3,[90],3]];
const index=makeIndex({gates,plazas:['PLUS/A','PLUS/B','MEX/C','?D'],rates:[{1:172},{0:182},220,null]});
const route=(points,ranges)=>({tolls:true,geometry:{coordinates:points.map(x=>[101+x/1000,3])},tollRanges:ranges});

test('closed fares use entry and exit in order and add any subsequent open toll',()=>{
 assert.equal(estimate(route([0,1.5,2.5,3.5],[[0,3]]),index),392);
 assert.equal(estimate(route([0,1.5,2.5,3.5],[[0,2],[1,3]]),index),392);
 assert.equal(estimate(route([1.5,2.5],[[0,1]]),index),null);
 assert.equal(estimate(route([3.5,2.5],[[0,1]]),index),null);
});
test('an unpriced plaza or unmatched separate stretch suppresses the whole estimate',()=>{
 assert.equal(estimate(route([0,2.5,4.5],[[0,2]]),index),null);
 assert.equal(estimate(route([0,2.5,6,7],[[0,1],[2,3]]),index),null);
 assert.equal(estimate(route([0,2.5],[[0,2]]),index),null);
});
test('a nearby ramp on another expressway is excluded from the price',()=>{
 const r=route([0,3.5],[[0,1]]);
 r.roadGuidance=[{pointIndex:0,roadNumbers:['E2']}];
 assert.equal(estimate(r,index),172);
});
test('published Class 1 data keeps ordered pairs in sen and open tolls separate',()=>{
 const id=name=>data.plazas.indexOf(name);
 assert.equal(data.rates[id('PLUS/BANDAR GAMUDA COVE')][id('PLUS/KLIA')],172);
 assert.equal(data.rates[id('PLUS/SOUTHVILLE CITY')][id('PLUS/AYER KEROH')],1107);
 assert.equal(data.rates[id('MEX/SALAK SELATAN')],200);
 for(const [lon,lat,headings,plaza] of data.gates){
   assert.ok(Number.isFinite(lon)&&Number.isFinite(lat)&&headings.length&&plaza>=0&&plaza<data.plazas.length);
 }
});

// Federal Gazette P.U. (A) 315/2026, effective 4 September 2026.
// Directed standard Class 1 fares; preserve nearby control fares.
test('LPT gazette corrections and unchanged reverse/control fares',()=>{
 const id=name=>data.plazas.indexOf('LPT/'+name);
 for(const [entry,exit,sen] of [["TELEMUNG","KARAK",3827],["KARAK","TELEMUNG",3827],["CHENEH","GAMBANG",682],["GAMBANG","CHENEH",682],["CUKAI","GAMBANG",797],["GAMBANG","CUKAI",797]]){
   assert.ok(id(entry)>=0&&id(exit)>=0);
   assert.equal(data.rates[id(entry)][id(exit)],sen,entry+' -> '+exit);
 }
});

// P.U. (A) 316/2026 First Schedule, exit Kerteh (Class 1, not Class 2).
test('LPT2 Ajil to Kerteh uses Class 1 and retains the reverse and adjacent controls',()=>{
 const id=name=>data.plazas.indexOf('LPT/'+name);
 for(const [entry,exit,sen] of [["AJIL","KERTEH",877],["KERTEH","AJIL",877],["AJIL","KIJAL",1000],["AJIL","PAKA",746]]){
   assert.ok(id(entry)>=0&&id(exit)>=0);
   assert.equal(data.rates[id(entry)][id(exit)],sen,entry+' -> '+exit);
 }
 assert.equal(data.rates[data.plazas.indexOf('?PELABUHAN KUANTAN')],null);
});
