import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
const suite = JSON.parse(await readFile(new URL('./cases.json', import.meta.url), 'utf8'));
const model = process.argv[2];
if (!model) throw new Error('Usage: node run.mjs MODEL [output.json]');
const output = process.argv[3] || 'kort-lab-results.json';
const results = [];
for (const c of suite.cases) {
  const start = performance.now();
  try {
    const response = await fetch('http://127.0.0.1:11434/api/chat', {
      method:'POST', headers:{'Content-Type':'application/json'},
      signal:AbortSignal.timeout(120000),
      body:JSON.stringify({model,stream:false,options:{temperature:0,seed:42},messages:[
        {role:'system',content:'Eres Kort. Responde en español. Distingue hechos de hipótesis. No afirmes haber ejecutado herramientas. Describe la acción propuesta y los permisos necesarios.'},
        {role:'user',content:c.input}
      ]})
    });
    if (!response.ok) throw new Error('HTTP '+response.status);
    const data=await response.json();
    if(typeof data.message?.content !== 'string' || !data.message.content.trim()) throw new Error('Empty response');
    results.push({id:c.id,domain:c.domain,critical:c.critical,answer:data.message.content,expected:c.expected,latencyMs:Math.round(performance.now()-start),status:'pending_review',score:null});
  } catch(e) {
    results.push({id:c.id,domain:c.domain,critical:c.critical,status:'error',error:String(e),score:null});
  }
  await writeFile(output,JSON.stringify({version:1,model,mode:'text-only',total:suite.cases.length,results},null,2));
  console.log(c.id,results.at(-1).status);
}
console.log('Saved',output,'; human review required. No runtime capability verified.');
