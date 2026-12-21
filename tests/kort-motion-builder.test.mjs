import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createKortStateStream} from "../apps/desktop-windows/lib/kort-state-stream.mjs";
import {createSseParser} from "../apps/desktop-windows/lib/kort-state-sse-parser.mjs";
import {STATES,normalizeState} from "../apps/desktop-windows/lib/kort-visual-contract.mjs";
import {MOTIONS,motionState,projectMotion,frameAt,attachKortMotion} from "../apps/desktop-windows/renderer/kort-motion.mjs";

const event=(state,extra={})=>({state,sourceEvent:"runtime_simulado",origin:"runtime_simulado",signalProvenance:"simulado",timestamp:"2026-12-20T08:00:00.000Z",realSignal:false,priority:state==="silencio"?"STOP":"reposo",reason:"simulado",canInterrupt:true,reducedMotion:false,noMolestar:false,motion:{reducedMotion:false,noMolestar:false,animate:true,interruptAllowed:true},...extra});
const line=s=>`event: estado\r\ndata: ${JSON.stringify(s)}\r\n\r\n`;
const until=async(fn,timeout=3000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(fn())return;await new Promise(r=>setTimeout(r,10))}throw Error("bounded wait timeout")};

test("live projection does not use companion timer states",()=>{
 assert.deepEqual(projectMotion({state:"aparicion"},true),{state:null,connected:false,reduced:true});
 for(const state of STATES){
  const view={state:"notificacion",runtimeMotion:{connection:"connected",state:normalizeState(event(state))}};
  assert.equal(projectMotion(view,true).state,state);
  assert.ok(MOTIONS[motionState(state)]);
  assert.equal(projectMotion({...view,runtimeMotion:{...view.runtimeMotion,connection:"disconnected"}},true).connected,false);
 }
});
test("canonical aliases, final frames, silence and reduced motion",()=>{
 assert.equal(motionState("atencion"),"curiosidad");assert.equal(motionState("salida_casa"),"aparicion");
 assert.equal(motionState("revelacion"),"recepcion_documento");assert.equal(motionState("ejecucion"),"pensamiento");
 assert.equal(frameAt(MOTIONS.aparicion,10000),55);assert.equal(frameAt(MOTIONS.regreso,10000),55);
 assert.equal(projectMotion({runtimeMotion:{connection:"connected",state:event("silencio")}}).reduced,true);
 assert.equal(projectMotion({config:{reducedMotion:true},runtimeMotion:{connection:"connected",state:event("escucha")}}).reduced,true);
});
test("SSE fragmentation and event validation",()=>{
 const states=[];let invalid=0;const parser=createSseParser(s=>states.push(s.state),{onInvalid:()=>invalid++});
 const text=STATES.map(s=>line(event(s))).join("")+line(event("reposo",{realSignal:true,signalProvenance:"simulado"}));
 for(const b of new TextEncoder().encode(text))parser.push(Uint8Array.of(b));
 assert.deepEqual(states,STATES);assert.equal(invalid,1);
});
test("non-loopback, credentials in URL and redirects forbidden",()=>{
 for(const baseUrl of ["https://127.0.0.1:8794","http://localhost:8794","http://127.0.0.1:8794/extra","http://user@127.0.0.1:8794","http://127.0.0.1:8794?q=x","http://127.0.0.1:8794#x"])
  assert.throws(()=>createKortStateStream({baseUrl}));
});
test("real HTTP transport with synthetic SSE fixture, credential rotation and reconnection",async()=>{
 let credential="a".repeat(64),state="reposo",streams=new Set(),calls=0;
 const server=createServer((req,res)=>{
  assert.equal(req.url,"/eventos-estado");if(req.headers.authorization!==`Bearer ${credential}`){res.writeHead(401);res.end();return}
  calls++;res.writeHead(200,{"content-type":"text/event-stream"});streams.add(res);res.on("close",()=>streams.delete(res));res.write(line(event(state)));
 });
 await new Promise((r,j)=>{server.once("error",j);server.listen(0,"127.0.0.1",r)});
 const views=[];const stream=createKortStateStream({baseUrl:`http://127.0.0.1:${server.address().port}`,readCredential:async()=>credential,onUpdate:v=>views.push(v),retryMs:20});
 try{
  stream.start();await until(()=>stream.getView().connection==="connected");
  for(const s of STATES.slice(1)){state=s;for(const res of streams)res.write(line(event(s)))}
  await until(()=>stream.getView().state?.state==="silencio");
  assert.deepEqual(views.filter(x=>x.connection==="connected").map(x=>x.state.state),STATES);
  credential="b".repeat(64);for(const r of streams)r.end();
  await until(()=>views.some(x=>x.connection==="disconnected"));await until(()=>calls>=2&&stream.getView().connection==="connected");
  assert.equal(stream.getView().state.state,"silencio");assert.equal(views.some(x=>JSON.stringify(x).includes(credential)),false);
 }finally{stream.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
});
test("invalid first event fails closed instead of inventing reposo",async()=>{
 let attempts=0;const updates=[];
 const stream=createKortStateStream({baseUrl:"http://127.0.0.1:8794",readCredential:async()=>"a".repeat(64),retryMs:20,
 fetchImpl:async(_url,options)=>{attempts++;assert.equal(options.redirect,"error");return new Response(line(event("reposo",{realSignal:true,signalProvenance:"simulado"})),{headers:{"content-type":"text/event-stream"}})},onUpdate:v=>updates.push(v)});
 try{stream.start();await until(()=>attempts>=2);assert.equal(updates.some(v=>v.connection==="connected"),false);assert.equal(stream.getView().state,null)}finally{stream.close()}
});

test("canvas compositor: one-shot, late sheet cancellation, freeze on loss and STOP (simulated DOM)",async()=>{
 const original={};for(const k of ["window","document","Image","matchMedia","requestAnimationFrame","cancelAnimationFrame"]){original[k]=globalThis[k]}
 const pending=new Map(),paint=[],attrs=new Map();let id=0,now=0;
 const cl={add(){},toggle(){}};
 const node={classList:cl,setAttribute(k,v){attrs.set(k,v)},removeAttribute(k){attrs.delete(k)},insertAdjacentElement(){},textContent:""};
 const canvas={...node,getContext(){return {clearRect(){},drawImage(img,sx){paint.push([img.file,sx/96])}}},remove(){}};
 globalThis.window={kortDesktop:{}};
 globalThis.document={createElement(){return canvas}};
 globalThis.Image=class{
  set src(url){this.file=url.split("/").at(-1).replace(".png","");this.naturalWidth=MOTIONS[this.file].frames*96;this.naturalHeight=110;queueMicrotask(()=>this.onload())}
 };
 globalThis.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
 globalThis.requestAnimationFrame=cb=>{pending.set(++id,cb);return id};
 globalThis.cancelAnimationFrame=i=>pending.delete(i);
 function tick(elapsed){const cbs=[...pending.values()];pending.clear();for(const cb of cbs)cb(performance.now()+elapsed)}
 const flush=()=>new Promise(r=>setImmediate(r));
 const view=(state,connection="connected")=>({runtimeMotion:{connection,state:event(state)}});
 try{
  const c=attachKortMotion({app:node,avatar:node,img:node,tag:node});
  c.apply(view("salida_casa"));c.apply(view("escucha"));await flush();
  assert.equal(paint.at(-1)[0],"escucha");assert.ok(!paint.some(([f])=>f==="aparicion"));
  c.apply(view("regreso"));await flush();tick(5000);assert.deepEqual(paint.at(-1),["regreso",55]);assert.equal(pending.size,0);
  c.apply(view("escucha"));await flush();tick(500);const last=paint.at(-1);
  c.apply(view("escucha","disconnected"));tick(900);assert.deepEqual(paint.at(-1),last);assert.equal(pending.size,0);
  c.apply(view("silencio"));await flush();tick(900);assert.deepEqual(paint.at(-1),["reposo",0]);assert.equal(pending.size,0);
  c.dispose();
 }finally{for(const [k,v] of Object.entries(original)){if(v===undefined)delete globalThis[k];else globalThis[k]=v}}
});
