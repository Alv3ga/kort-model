/** Pure visual layer for the existing companion state. No tools, permissions,
 * file reads, model calls, new state transitions, writes or actions. */
export const MOTIONS=Object.freeze({
 reposo:{file:'reposo',frames:8,interval:300,loop:true},
 aparicion:{file:'aparicion',frames:56,interval:30,loop:false},
 curiosidad:{file:'curiosidad',frames:8,interval:130,loop:true},
 escucha:{file:'escucha',frames:4,interval:420,loop:true},
 pensamiento:{file:'pensamiento',frames:6,interval:270,loop:true},
 respuesta:{file:'respuesta',frames:8,interval:150,loop:true},
 recepcion_documento:{file:'recepcion_documento',frames:7,interval:135,loop:false},
 regreso:{file:'regreso',frames:56,interval:26,loop:false}
});
export function motionState(state){return Object.hasOwn(MOTIONS,state)?state:['conversacion','notificacion'].includes(state)?'respuesta':state==='retirada'?'regreso':'reposo'}
export function frameAt(spec,elapsed,reduced=false){
 if(reduced)return spec.loop?0:spec.frames-1;
 const i=Math.floor(Math.max(0,elapsed)/spec.interval);
 return spec.loop?i%spec.frames:Math.min(i,spec.frames-1);
}
export function motionAssetUrl(name){
 const file=String(name??'').replace(/[^a-z0-9_]/gi,'');
 if(typeof window!=='undefined'&&window.kortDesktop)return 'kort-asset://motion/'+file+'.png';
 return new URL('../assets/kort-original/motion/'+file+'.png',import.meta.url).href;
}
export function attachKortMotion({app,avatar,img,tag}){
 const preferences=matchMedia('(prefers-reduced-motion: reduce)');
 const local=name=>motionAssetUrl(name);
 let state=null,ready=false,serial=0,raf=0,start=0;
 function fallback(){ready=false;img.classList.add('hidden');avatar.classList.remove('original-active');app.classList.remove('kort-original-render');tag.textContent='PLACEHOLDER';cancelAnimationFrame(raf)}
 function applyReady(){avatar.classList.toggle('original-active',ready);app.classList.toggle('kort-original-render',ready);img.classList.toggle('hidden',!ready);tag.textContent=ready?'ORIGINAL · REVISIÓN':'PLACEHOLDER'}
 function apply(view){
  const next=motionState(view.state);
  if(!['original_complete','original_partial'].includes(view.avatar?.tier)){state=null;serial++;fallback();return}
  if(next===state){applyReady();return}
  state=next;const spec=MOTIONS[state],token=++serial;fallback();
  function draw(now){
   if(token!==serial||!ready)return;
   const index=frameAt(spec,now-start,preferences.matches);
   img.style.transform='translateX('+(-index*96)+'px)';
   if(!preferences.matches&&(spec.loop||index<spec.frames-1))raf=requestAnimationFrame(draw)
  }
  img.onload=()=>{
   if(token!==serial)return;
   if(img.naturalWidth!==96*spec.frames||img.naturalHeight!==110){fallback();return}
   ready=true;img.style.width=(96*spec.frames)+'px';img.style.height='110px';start=performance.now();draw(start);applyReady();
  };
  img.onerror=()=>{if(token===serial)fallback()};
  img.src=local(spec.file);
 }
 return {apply,dispose(){serial++;state=null;fallback();img.onload=img.onerror=null;}};
}
