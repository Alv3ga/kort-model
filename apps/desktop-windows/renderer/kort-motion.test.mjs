import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MOTIONS,motionState,frameAt,motionAssetUrl} from './kort-motion.mjs';
import {access, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
test('All eight existing companion states have a visual contract',()=>{
 assert.equal(Object.keys(MOTIONS).length,8);
 for(const [state,m] of Object.entries(MOTIONS)){assert.equal(motionState(state),state);assert(m.frames>0&&m.interval>0)}
 assert.equal(motionState('notificacion'),'respuesta');assert.equal(motionState('retirada'),'regreso');assert.equal(motionState('../../file'),'reposo');
 assert.equal(motionState('ejecucion'),'pensamiento');assert.notEqual(motionState('ejecucion'),'reposo');
 assert.equal(motionState('conversacion'),'respuesta');assert.equal(motionState('aviso'),'respuesta');
 assert.equal(motionState('acompanamiento'),'respuesta');assert.equal(motionState('resultados'),'respuesta');
 assert.equal(motionState('regreso_casa'),'regreso');
});
test('Appearance and return terminate; idle loops; reduced motion uses deterministic frame',()=>{
 assert.equal(frameAt(MOTIONS.aparicion,0),0);assert.equal(frameAt(MOTIONS.aparicion,3000),55);
 assert.equal(frameAt(MOTIONS.regreso,4000),55);assert.equal(frameAt(MOTIONS.reposo,2400),0);
 assert.equal(frameAt(MOTIONS.aparicion,0,true),55);assert.equal(frameAt(MOTIONS.escucha,3000,true),0);
});
test('motion sheets exist and fixture URLs stay relative without kortDesktop',async()=>{
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../assets/kort-original/motion');
 for(const spec of Object.values(MOTIONS)){
  await access(path.join(root,spec.file+'.png'));
  assert.match(motionAssetUrl(spec.file),new RegExp('motion/'+spec.file+'\\.png$'));
 }
});
test('compact state label sits below the quick input and expanded avatar crops one spritesheet frame',async()=>{
 const dir=path.dirname(fileURLToPath(import.meta.url));
 const css=await readFile(path.join(dir,'styles.css'),'utf8');
 const expandedCss=await readFile(path.join(dir,'expanded.css'),'utf8');
 const expandedHtml=await readFile(path.join(dir,'expanded.html'),'utf8');
 assert.match(css,/\.app\.presence-compact \.drag-hint\s*\{[^}]*top:\s*164px/);
 assert.match(css,/\.app\.presence-compact \.quick-form\s*\{[^}]*top:\s*120px/);
 assert.match(expandedHtml,/class="companion-frame"/);
 assert.match(expandedCss,/\.companion-frame\s*\{[^}]*overflow:\s*hidden/);
 assert.match(expandedCss,/#companion-art[\s\S]*height:\s*124px/);
 assert.match(expandedCss,/#companion-art[\s\S]*width:\s*auto/);
 assert.doesNotMatch(expandedCss,/\.companion img\s*\{[^}]*object-fit:\s*contain/);
 const expandedJs=await readFile(path.join(dir,'expanded.js'),'utf8');
 assert.match(expandedJs,/HUMAN_STATE/);
 assert.match(expandedHtml,/PENDING_HUMAN_APPROVAL/);
});
