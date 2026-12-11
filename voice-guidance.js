/* Both turns and alerts follow the passenger app's language. */
(() => {
 'use strict';
 const thresholds=[2000,1000,500,200,50],spoken=new Set();
 const language=()=>window.JalanLanguage?.code||'en';
 const bm=()=>language()==='ms';
 const locale=()=>bm()?'ms-MY':'en-GB';
 let lastAt=0,mode='mute',generation=0;
 try{const value=localStorage.getItem('jalan-voice-mode-v1');if(['full','alerts','mute'].includes(value))mode=value;}catch{}
 const synthesis=!!window.speechSynthesis&&typeof window.SpeechSynthesisUtterance==='function';
 const recordings=()=>{
  const audio=bm()?window.JalanMalayAudio:window.JalanEnglishAudio;
  return audio?.available?audio:null;
 };
 let deviceVoices=[];
 function refreshVoices(){
  try{deviceVoices=synthesis?Array.from(speechSynthesis.getVoices()):[];}catch{deviceVoices=[];}
 }
 function automaticVoice(){
  const matches=deviceVoices.filter(v=>v.lang.toLowerCase().split(/[-_]/)[0]===language());
  return matches.find(v=>v.default) ||
    matches.find(v=>v.lang.replace('_','-').toLowerCase()===locale().toLowerCase()) || matches[0];
 }
 // Some browsers can speak the requested English locale before listing voices.
 const canSpeak=(voice)=>synthesis&&(!!voice||(!bm()&&!deviceVoices.length));
 let prepared=false,primer=null,startTimer=null,currentUtterance=null;
 function prepare(){
  if(mode==='mute'||document.hidden)return;
  const voice=automaticVoice();
  const useSpeech=canSpeak(voice);
  recordings()?.unlock(!useSpeech);
  if(!useSpeech||prepared)return;
  // A real, silent utterance during a tap opens the device speech channel.
  // Keep its wrapper alive until the browser responds.
  try{
   const warmup=new SpeechSynthesisUtterance('JALAN');
   warmup.lang=voice?.lang||locale();
   if(voice)warmup.voice=voice;
   warmup.volume=0;
   warmup.onend=()=>{if(primer===warmup)primer=null;};
   warmup.onerror=()=>{if(primer===warmup){primer=null;prepared=false;}};
   primer=warmup;prepared=true;
   if(speechSynthesis.paused)speechSynthesis.resume();
   speechSynthesis.speak(warmup);
  }catch{primer=null;prepared=false;}
 }
 function cancel(){
  generation++;
  window.clearTimeout?.(startTimer);currentUtterance=null;primer=null;
  window.JalanEnglishAudio?.cancel();
  window.JalanMalayAudio?.cancel();
  if(synthesis)speechSynthesis.cancel();
 }
 function speak(text,record){
  if(document.hidden)return false;
  cancel();const id=generation;
  const fallback=()=>{
   const audio=recordings();
   return id===generation&&!!audio&&record(audio);
  };
  const voice=automaticVoice();
  if(!canSpeak(voice))return fallback();
  try{
   const utterance=new SpeechSynthesisUtterance(text);
   if(voice)utterance.voice=voice;
   utterance.lang=voice?.lang||locale();utterance.rate=.95;
   currentUtterance=utterance;
   const stopWaiting=()=>{if(currentUtterance===utterance)window.clearTimeout?.(startTimer);};
   function recover(){
    if(id!==generation||currentUtterance!==utterance)return;
    stopWaiting();currentUtterance=null;prepared=false;
    utterance.onend=utterance.onerror=null;
    speechSynthesis.cancel();
    fallback();
   }
   utterance.onstart=stopWaiting;
   utterance.onend=()=>{stopWaiting();if(currentUtterance===utterance)currentUtterance=null;};
   utterance.onerror=recover;
   // Some device engines accept a phrase but never start it. Play the same
   // manoeuvre from the bundled language recording if it is still current.
   if(recordings())startTimer=window.setTimeout?.(recover,1800);
   if(speechSynthesis.paused)speechSynthesis.resume();
   speechSynthesis.speak(utterance);return true;
  }catch{window.clearTimeout?.(startTimer);currentUtterance=null;return fallback();}
 }
 function setMode(value){
  if(!['full','alerts','mute'].includes(value))return false;
  const changed=mode!==value;
  mode=value;
  try{localStorage.setItem('jalan-voice-mode-v1',value);}catch{}
  if(mode==='mute'){cancel();prepared=false;return true;}
  if(changed){cancel();prepared=false;if(mode==='full')reset();}
  prepare();
  return true;
 }
 function reset(){spoken.clear();lastAt=0;}
 function announce(mode,id,distance,action,step){
  if(mode!=='full'||!Number.isFinite(distance)||distance<0||document.hidden)return;
  const threshold=thresholds.find(t=>distance<=t&&distance>Math.max(0,t===50?12:t===200?50:t===500?200:t===1000?500:1000));
  if(!threshold)return;
  const token=String(id)+':'+threshold;
  if(spoken.has(token)||Date.now()-lastAt<3500)return;
  let phrase;
  if(bm()){
   const direction=window.JalanManeuvers.action(step,action,'ms');
   phrase=threshold===50?direction:`Dalam ${threshold>=1000?threshold/1000+' kilometer':threshold+' meter'}, ${direction.charAt(0).toLowerCase()+direction.slice(1)}`;
  }else phrase=threshold===50?String(action):`In ${threshold>=1000?threshold/1000+' kilometer'+(threshold>1000?'s':''):threshold+' meters'}, ${action}`;
  const record=audio=>{
   let key=window.JalanManeuvers.audioKey(step,action);
   if(key==='roundabout'){const exit=window.JalanManeuvers.roundaboutExit(step,action);if(exit)key+='-'+exit;}
   return audio.speak(key,threshold);
  };
  if(speak(phrase,record)){spoken.add(token);lastAt=Date.now();}
 }
 function alert(mode,text){
  if(mode==='mute'||Date.now()-lastAt<3500)return false;
  const phrase=bm()?window.JalanLanguage.translate(text):text;
  if(!speak(phrase,audio=>audio.alert(text)))return false;
  lastAt=Date.now();
  return true;
 }
 const nextMode=mode=>mode==='mute'?'full':mode==='full'?'alerts':'mute';
 const label=mode=>mode==='full'?'Full guidance':mode==='alerts'?'Alerts only':'Mute';
 window.JalanVoice={reset,cancel,prepare,announce,alert,nextMode,label,setMode,getMode:()=>mode};
 if(synthesis)speechSynthesis.addEventListener('voiceschanged',refreshVoices);
 window.addEventListener?.('jalan:language-change',()=>{cancel();prepared=false;refreshVoices();prepare();});
 window.addEventListener?.('jalan:journey-stop',cancel);
 // Covers a saved voice mode on the first real interaction, including picking
 // a destination before automatic Go and tapping Go directly.
 const userGesture=event=>{
  if(event.isTrusted&&!prepared)prepare();
 };
 document.addEventListener?.('click',userGesture,true);
 document.addEventListener?.('keydown',userGesture,true);
 document.addEventListener?.('visibilitychange',()=>{if(document.hidden){cancel();prepared=false;}});
 window.addEventListener?.('pagehide',()=>{cancel();prepared=false;});
 refreshVoices();
})();
