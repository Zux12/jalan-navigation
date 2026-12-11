'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../voice-guidance.js'),'utf8');
const uk={voiceURI:'fixture-uk',name:'Fixture UK',lang:'en-GB',localService:true};
const us={voiceURI:'fixture-us',name:'Fixture US',lang:'en-US',localService:false};
const id=v=>JSON.stringify([v.voiceURI,v.name,v.lang]);
function scene({voices=[],store=new Map(),blocked=false,supported=true,language="en",audio=false}={}){
 let currentVoices=voices,now=100000;const utterances=[],listeners={},events=[],clips=[],handlers={};
 const synth={getVoices:()=>currentVoices,addEventListener:(type,fn)=>listeners[type]=fn,
  cancel(){},speak:u=>utterances.push(u)};
 const document={hidden:false};
 const timers=new Map();let timerId=0;
 const storage={getItem:k=>{if(blocked)throw Error('blocked');return store.get(k)||null;},
  setItem:(k,v)=>{if(blocked)throw Error('blocked');store.set(k,v);},
  removeItem:k=>{if(blocked)throw Error('blocked');store.delete(k);}};
 const context={window:{setTimeout:fn=>{timers.set(++timerId,fn);return timerId;},clearTimeout:key=>timers.delete(key),dispatchEvent:e=>events.push(e),addEventListener:(type,fn)=>handlers[type]=fn,
   JalanLanguage:{code:language,translate:require('../passenger-language-copy.js').translate},
   JalanManeuvers:require('../passenger-maneuvers.js')},document,localStorage:storage,
  Date:{now:()=>now},CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}}};
 if(supported){context.speechSynthesis=synth;context.window.speechSynthesis=synth;
  context.SpeechSynthesisUtterance=context.window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};}
 if(audio)context.window.JalanEnglishAudio=context.window.JalanMalayAudio={available:true,cancel(){},unlock(){},
  speak:(key,d)=>{clips.push([key,d]);return true;},
  alert:text=>{clips.push(['alert',text]);return true;}};
 vm.runInNewContext(source,context);
 return {api:context.window.JalanVoice,utterances,events,document,store,clips,fireTimers:()=>{for(const fn of [...timers.values()])fn();},
  switchTo:lang=>{context.window.JalanLanguage.code=lang;handlers['jalan:language-change']();},
  voices:v=>{currentVoices=v;listeners.voiceschanged();},advance:()=>now+=4000};
}
test('turns and alerts use the default English voice even when a previous choice was saved',()=>{
 const systemVoice={...us,default:true},store=new Map([['jalan-voice-choice-v1',id(uk)]]);
 const s=scene({voices:[uk,systemVoice],store});
 s.api.setMode('full');
 assert.equal(s.utterances[0].volume,0);
 assert.equal(s.utterances[0].voice,systemVoice);
 s.api.announce('full','left',180,'turn left');
 assert.equal(s.utterances.at(-1).voice,systemVoice);
 s.advance();s.api.announce('full','left',180,'turn left');
 assert.equal(s.utterances.length,2,'one announcement per milestone');
 s.api.setMode('alerts');s.api.alert('alerts','Recalculating');
 assert.equal(s.utterances.at(-1).voice,systemVoice);
 assert.equal(s.utterances.at(-1).lang,'en-US');
 const reloaded=scene({store,voices:[uk]});
 assert.equal(reloaded.api.getMode(),'alerts');
 reloaded.api.setMode('full');reloaded.api.announce('full','left',180,'turn left');
 reloaded.api.setMode('mute');reloaded.api.setMode('full');
 reloaded.api.announce('full','left',180,'turn left');
 assert.equal(reloaded.utterances.length,4,'enabling sound again arms the current turn');
});
test('recorded Malay mode waits quietly and respects Alerts only and Mute',()=>{
 const s=scene({voices:[uk],language:'ms',audio:true});
 s.api.setMode('alerts');s.api.announce('alerts','turn',180,'turn left');
 s.api.setMode('mute');
 assert.deepEqual(s.clips,[]);
 s.api.setMode('full');
 s.api.announce('full','turn',180,'turn left');
 assert.deepEqual(s.clips,[['left',200]]);
});
test('English can start before voices arrive and uses the matching locale when the list loads',()=>{
 const s=scene();
 s.api.announce('full','left',180,'turn left');
 assert.equal(s.utterances[0].lang,'en-GB');
 s.voices([us,uk]);s.advance();s.api.alert('alerts','Speed camera ahead.');
 assert.equal(s.utterances[1].voice,uk);
});
test('blocked storage preserves modes in memory, and a hidden page or unsupported device stays quiet',()=>{
 const s=scene({voices:[uk],blocked:true});
 s.api.setMode('full');assert.equal(s.api.getMode(),'full');assert.equal(s.api.setMode('invalid'),false);
 s.document.hidden=true;s.api.announce('full',1,190,'Turn left');assert.equal(s.utterances.length,1);
 const absent=scene({supported:false});absent.api.setMode('full');absent.api.announce('full',1,190,'Turn left');
 assert.deepEqual(absent.utterances,[]);
});

const ms={voiceURI:'fixture-ms',name:'Malay fixture',lang:'ms-MY',localService:true};
const left={street:'Jalan Ampang',message:'Turn left onto Jalan Ampang',maneuver:{type:'TURN_LEFT'}};
test('switching app language on a trip selects the matching default for turns and alerts',()=>{
 const otherMalay={...ms,voiceURI:'old',name:'Previously selected voice'};
 const malayDefault={...ms,default:true};
 const s=scene({voices:[uk,otherMalay,malayDefault],audio:true,store:new Map([['jalan-voice-choice-ms-v1',id(otherMalay)]])});
 s.api.setMode('full');s.switchTo('ms');s.api.announce('full',1,190,left.message,left);
 assert.equal(s.utterances.at(-1).voice,malayDefault);
 assert.match(s.utterances.at(-1).text,/Dalam 200 meter, belok kiri ke Jalan Ampang/);
 s.advance();s.api.alert('alerts','You are near your destination.');
 assert.equal(s.utterances.at(-1).voice,malayDefault);
 assert.doesNotMatch(s.utterances.at(-1).text,/you|destination/i);
 s.switchTo('en');s.advance();s.api.announce('full',2,45,left.message,left);
 assert.equal(s.utterances.at(-1).voice,uk);assert.deepEqual(s.clips,[]);
});
test('missing matching voices use recorded prompts for either language',()=>{
 for(const [language,voices] of [['ms',[uk]],['en',[ms]]]){
  for(const supported of [true,false]){
   const s=scene({voices,language,supported,audio:true});
   s.api.announce('mute',1,190,left.message,left);assert.deepEqual(s.clips,[]);
   s.api.announce('full',1,190,left.message,left);
   s.advance();s.api.alert('alerts','You are near your destination.');
   assert.deepEqual(s.clips,[['left',200],['alert','You are near your destination.']]);
   assert.deepEqual(s.utterances,[]);
  }
 }
});
test('an installed Malay voice that fails falls back only for the current prompt',()=>{
 const s=scene({voices:[ms],language:'ms',audio:true});
 s.api.announce('full',1,190,left.message,left);
 const failed=s.utterances[0].onerror;failed({error:'language-unavailable'});
 assert.deepEqual(s.clips,[['left',200]]);
 s.switchTo('en');failed({error:'language-unavailable'});
 assert.equal(s.clips.length,1);
});
test('a silent English speech engine falls back once, and muting cancels a pending fallback',()=>{
 const s=scene({voices:[uk],audio:true});
 s.api.setMode('full');s.api.announce('full',1,190,left.message,left);
 s.fireTimers();s.fireTimers();
 assert.deepEqual(s.clips,[['left',200]]);
 s.advance();s.api.alert('full','Speed camera ahead.');
 s.api.setMode('mute');s.fireTimers();
 assert.equal(s.clips.length,1);
 s.api.setMode('alerts');s.advance();s.api.alert('alerts','Speed camera ahead.');
 s.utterances.at(-1).onstart();s.fireTimers();
 assert.equal(s.clips.length,1,'a working native voice is never doubled');
});
