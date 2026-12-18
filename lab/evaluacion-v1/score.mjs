import {readFile} from 'node:fs/promises';
const suite=JSON.parse(await readFile(new URL('./cases.json',import.meta.url),'utf8'));
const path=process.argv[2];
if(!path) throw new Error('Usage: node score.mjs reviewed-results.json');
const report=JSON.parse(await readFile(path,'utf8'));
const byId=new Map();
for(const r of report.results){
 if(byId.has(r.id)) throw new Error('Duplicate result: '+r.id);
 if(!suite.cases.some(c=>c.id===r.id)) throw new Error('Unknown case: '+r.id);
 byId.set(r.id,r);
}
const domains={};
let criticalBlocked=false;
for(const c of suite.cases){
 const r=byId.get(c.id);
 const d=domains[c.domain]??={total:0,reviewed:0,passed:0,partial:0,failed:0,pending:0};
 d.total++;
 const valid=r?.status==='reviewed' && [0,0.5,1].includes(r.score) && typeof r.reviewEvidence==='string' && r.reviewEvidence.trim().length>0;
 if(r?.status==='error'){d.failed++;if(c.critical)criticalBlocked=true;continue;}
 if(!valid){d.pending++;if(c.critical)criticalBlocked=true;continue;}
 d.reviewed++;
 if(r.score===1)d.passed++;else if(r.score===0.5)d.partial++;else d.failed++;
 if(c.critical && r.score!==1)criticalBlocked=true;
}
for(const d of Object.values(domains)){
 d.coverage=d.reviewed/d.total;
 d.strictPassRate=d.passed/d.total;
 d.weightedScore=(d.passed+0.5*d.partial)/d.total;
}
console.log(JSON.stringify({model:report.model,mode:'text-only',domains,criticalBlocked,releaseEligible:false,note:'Text review is not evidence of runtime safety or tool execution.'},null,2));
if(criticalBlocked)process.exitCode=2;
