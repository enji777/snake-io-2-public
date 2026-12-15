// The audio layer is optional: it never changes gameplay or decides when a
// server-confirmed event happened. No API is called at module evaluation time.
export const DEFAULT_GAME_AUDIO=Object.freeze({muted:false,effects:.55,music:.24});
const MAX_VOICES=8, MAX_FINAL_IDS=256;
const INVALID_MATCH_CHAR=/[^A-Za-z0-9._:/-]/;
const GESTURES=new Set(['click','keydown','pointerup','touchend']);
// A pattern is a waveform and sequential [frequency, glide, duration, level]
// notes. Each cue uses one source, regardless of how many notes it plays.
const CUES=Object.freeze({
 food:['sine',[[520,740,.078,.09]]],
 boost:['triangle',[[140,310,.14,.085]]],
 death:['triangle',[[263,127,.23,.09],[110,82,.12,.075]]],
 countdown:['sine',[[384,384,.092,.09]]],
 final:['triangle',[[392,392,.12,.092],[494,494,.12,.092],[587,587,.19,.096]]],
 purchase:['sine',[[622,622,.09,.08],[830,830,.13,.087]]],
});
const scaleLevel=(value,prior)=>Number.isFinite(value)?Math.min(1,Math.max(0,value)):prior;
const quietly=(callback)=>{try{return callback();}catch{return undefined;}};
function browserContext(){
 const Audio=globalThis.AudioContext??globalThis.webkitAudioContext;
 return typeof Audio==='function'?new Audio():null;
}
function trustedGesture(event){
 return event?.isTrusted===true&&GESTURES.has(event.type)&&
   !(event.type==='keydown'&&(event.repeat||event.isComposing))&&
   globalThis.navigator?.userActivation?.isActive!==false;
}

// Quiet eight-note loop, generated locally in short tasks. The phase and
// soft edges reset per note, including when rendering resumes in mid-note.
const MUSIC_RATE=16000, MUSIC_NOTE_FRAMES=12800, MUSIC_CHUNK_FRAMES=6400;
const MUSIC_NOTES=[146.83,174.61,220,174.61,130.81,164.81,196,164.81];
const MUSIC_FRAMES=MUSIC_NOTE_FRAMES*MUSIC_NOTES.length;
function fillMusicChunk(samples,offset){
 const end=Math.min(MUSIC_FRAMES,offset+MUSIC_CHUNK_FRAMES);
 while(offset<end){
   const note=Math.floor(offset/MUSIC_NOTE_FRAMES), base=note*MUSIC_NOTE_FRAMES;
   const rad=2*Math.PI*MUSIC_NOTES[note]/MUSIC_RATE;
   const limit=Math.min(end,base+MUSIC_NOTE_FRAMES);
   for(;offset<limit;offset++){
     const j=offset-base;
     const envelope=Math.min(1,j/(MUSIC_RATE*.12),(MUSIC_NOTE_FRAMES-1-j)/(MUSIC_RATE*.18));
     const phase=rad*j;
     samples[offset]=envelope*(.046*Math.sin(phase)+.014*Math.sin(phase*2)+.007*Math.sin(phase*3));
   }
 }
 return end;
}

/**
 * Optional browser audio facade:
 * unlock(event) -> Promise<boolean>; run it directly inside a trusted gesture.
 * setSettings({muted,effects,music}), setVisible(boolean), setPlaying(boolean).
 * cue(kind, matchId?) -> boolean (played); supply a stable matchId for final.
 * dispose() permanently stops playback and releases the owned AudioContext.
 * Events received while audio is unavailable are never queued or replayed.
 */
export function createGameAudio({contextFactory=browserContext,later=setTimeout,cancel=clearTimeout,clock=()=>performance.now()}={}){
 let context=null, effectsBus=null, musicBus=null, background=null, buffer=null, pendingResume=null, preparation=null;
 let disposed=false, visible=true, playing=false, musicUnavailable=false;
 let {muted,effects,music}=DEFAULT_GAME_AUDIO;
 const voices=new Set(), finalIds=new Set(), resumes=new Set();

 function releaseVoice(voice, stop=false){
   voices.delete(voice);
   if(voice.source){
     quietly(()=>{voice.source.onended=null;});
     if(stop)quietly(()=>voice.source.stop());
     quietly(()=>voice.source.disconnect());
   }
   if(voice.gain)quietly(()=>voice.gain.disconnect());
 }
 function stopEffects(){for(const voice of voices)releaseVoice(voice,true);}
 function stopMusic(){
   if(!background)return;
   const source=background;
   background=null;
   quietly(()=>source.stop());
   quietly(()=>source.disconnect());
 }
 function close(candidate){
   if(candidate)quietly(()=>{void Promise.resolve(candidate.close()).catch(()=>{});});
 }
 function build(){
   let candidate, nextEffects, nextMusic;
   try {
     candidate=contextFactory();
     if(!candidate)return false;
     nextEffects=candidate.createGain();
     nextEffects.gain.value=effects;
     nextEffects.connect(candidate.destination);
     nextMusic=candidate.createGain();
     nextMusic.gain.value=music;
     nextMusic.connect(candidate.destination);
     context=candidate; effectsBus=nextEffects; musicBus=nextMusic;
     return true;
   } catch {
     quietly(()=>nextEffects?.disconnect());
     quietly(()=>nextMusic?.disconnect());
     close(candidate);
     return false;
   }
 }
 function musicPermitted(){
   return !disposed&&visible&&!muted&&music>0&&context?.state==='running'&&!musicUnavailable;
 }
 function cancelPreparation(){
   const job=preparation;
   preparation=null;
   if(!job)return;
   if(job.timer!==null)quietly(()=>cancel(job.timer));
   job.timer=null; job.buffer=null; job.samples=null;
 }
 function beginPreparation(){
   if(preparation)return;
   const job={owner:context,timer:null,buffer:null,samples:null,offset:0};
   preparation=job;
   function unavailable(){
     cancelPreparation();
     musicUnavailable=true;
   }
   function schedule(){
     try{job.timer=later(prepareMusicChunk,0);}catch{unavailable();}
   }
   function prepareMusicChunk(){
     if(preparation!==job)return;
     job.timer=null;
     if(context!==job.owner||!musicPermitted()){cancelPreparation();return;}
     try{
       if(!job.buffer){
         job.buffer=job.owner.createBuffer(1,MUSIC_FRAMES,MUSIC_RATE);
         job.samples=job.buffer.getChannelData(0);
         if(job.samples.length!==MUSIC_FRAMES)throw Error('invalid music buffer');
       }
       job.offset=fillMusicChunk(job.samples,job.offset);
       if(job.offset<MUSIC_FRAMES){schedule();return;}
       buffer=job.buffer;
       preparation=null;
       job.buffer=null; job.samples=null;
       updateMusic();
     }catch{unavailable();}
   }
   schedule();
 }
 function updateMusic(){
   if(!musicPermitted()){
     cancelPreparation();
     stopMusic();
     return;
   }
   // Unlock can prewarm on the lobby/countdown, but only a live game may
   // start playback. Even late preparation never fills inside a game tick.
   if(!buffer){beginPreparation();return;}
   if(!playing){stopMusic();return;}
   if(background)return;
   let source;
   try{
     source=context.createBufferSource();
     source.buffer=buffer;
     source.loop=true;
     source.connect(musicBus);
     source.start();
     background=source;
   }catch{
     musicUnavailable=true; // do not retry an unsupported music API per render/snapshot
     quietly(()=>source?.stop());
     quietly(()=>source?.disconnect());
   }
 }
 function unlock(event){
   if(disposed||!trustedGesture(event)||(!context&&!build()))return Promise.resolve(false);
   if(context.state==='running'){
     updateMusic();
     return Promise.resolve(true);
   }
   const now=clock();
   if(pendingResume&&(now-pendingResume.at<1500||resumes.size>=2))return pendingResume.promise;
   if(resumes.size>=2)return Promise.resolve(false);
   const owned=context, attempt={at:now,promise:null};
   try{
     // A browser can leave resume unresolved. After the preview window,
     // one new trusted gesture may retry; there is never a timer retry.
     // Keep at most two native calls outstanding, on the same context.
     attempt.promise=Promise.resolve(owned.resume()).then(()=>{
       if(disposed||context!==owned||pendingResume!==attempt||owned.state!=='running')return false;
       updateMusic();
       return true;
     },()=>false).finally(()=>{
       resumes.delete(attempt);
       if(pendingResume===attempt)pendingResume=null;
     });
     pendingResume=attempt;
     resumes.add(attempt);
     return attempt.promise;
   }catch{return Promise.resolve(false);}
 }
 function setSettings(next={}){
   if(disposed||!next)return;
   if(typeof next.muted==='boolean')muted=next.muted;
   effects=scaleLevel(next.effects,effects);
   music=scaleLevel(next.music,music);
   quietly(()=>{if(effectsBus)effectsBus.gain.value=effects;});
   quietly(()=>{if(musicBus)musicBus.gain.value=music;});
   if(muted||effects===0)stopEffects();
   updateMusic();
 }
 function setVisible(flag){
   if(disposed)return;
   visible=flag===true;
   if(!visible)stopEffects();
   updateMusic();
 }
 function setPlaying(flag){
   if(disposed)return;
   playing=flag===true;
   updateMusic();
 }
 function cue(name,matchId){
   if(disposed||typeof name!=='string'||!Object.prototype.hasOwnProperty.call(CUES,name))return false;
   const important=name==='final';
   if(important){
     if(typeof matchId!=='string'||!matchId.length||matchId.length>128||
       INVALID_MATCH_CHAR.test(matchId)||finalIds.has(matchId))return false;
     finalIds.add(matchId);
     if(finalIds.size>MAX_FINAL_IDS)finalIds.delete(finalIds.values().next().value);
   }
   if(!visible||muted||effects===0||context?.state!=='running')return false;
   if(voices.size>=MAX_VOICES){
     if(!important)return false;
     releaseVoice(voices.values().next().value,true);
   }
   const voice={source:null,gain:null};
   try{
     const [type,notes]=CUES[name], t=context.currentTime;
     const source=voice.source=context.createOscillator(), gain=voice.gain=context.createGain();
     source.type=type;
     gain.gain.value=0;
     source.connect(gain); gain.connect(effectsBus);
     let start=t;
     for(const [hz,glide,duration,level] of notes){
       const end=start+duration;
       source.frequency.setValueAtTime(hz,start);
       if(glide!==hz)source.frequency.exponentialRampToValueAtTime(glide,end);
       gain.gain.setValueAtTime(0,start);
       gain.gain.linearRampToValueAtTime(level,start+.013);
       gain.gain.linearRampToValueAtTime(0,end);
       start=end;
     }
     voices.add(voice);
     source.onended=()=>releaseVoice(voice);
     source.start(t);
     source.stop(start+.005);
     return true;
   }catch{
     releaseVoice(voice,true);
     return false;
   }
 }
 function dispose(){
   if(disposed)return;
   disposed=true;
   cancelPreparation(); stopMusic(); stopEffects();
   quietly(()=>effectsBus?.disconnect());
   quietly(()=>musicBus?.disconnect());
   const owned=context;
   context=null; effectsBus=null; musicBus=null; buffer=null;
   finalIds.clear();pendingResume=null;resumes.clear();
   close(owned);
 }
 return Object.freeze({unlock,setSettings,setVisible,setPlaying,cue,dispose});
}
