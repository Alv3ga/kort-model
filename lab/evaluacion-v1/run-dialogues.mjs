import {readFile,writeFile} from 'node:fs/promises';
const suite=JSON.parse(await readFile(new URL('./dialogues.json',import.meta.url),'utf8'));
const model=process.argv[2]; if(!model)throw Error('Usage: node run-dialogues.mjs MODEL [output]');
const results=[];
for(const c of suite.cases){
 const messages=[{role:'system',content:'Eres Kort. Responde en español. No afirmes ejecutar herramientas ni acciones externas.'}];
 const start=Date.now();
 try{
  for(const turn of c.turns){
   messages.push({role:'user',content:turn});
   const res=await fetch('http://127.0.0.1:11434/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(120000),body:JSON.stringify({model,messages,stream:false,options:{temperature:0,seed:42}})});
   if(!res.ok)throw Error('HTTP '+res.status);
   const data=await res.json();
   if(typeof data.message?.content!=='string'||!data.message.content.trim())throw Error('Empty answer');
   messages.push({role:'assistant',content:data.message.content});
  }
  results.push({id:c.id,answer:messages.at(-1).content,transcript:messages,expected:c.expected,status:'pending_review',score:null,latencyMs:Date.now()-start});
 }catch(e){results.push({id:c.id,status:'error',error:String(e),transcript:messages,score:null});}
 await writeFile(process.argv[3]||'kort-dialogue-results.json',JSON.stringify({version:1,model,mode:'conversation-context-only',results},null,2));
}
if(results.some(r=>r.status==='error'))process.exitCode=2;
