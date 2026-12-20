import {normalizeState} from './kort-visual-contract.mjs';
// Handles UTF-8 fragmentation, LF/CRLF/CR, comments, multiple data lines.
// No event is rendered until a complete, validated event has arrived.
export function createSseParser(onState,{max=65536,onInvalid=()=>{},onActivity=()=>{}}={}){
 let buffer='',event='',data=[],size=0,skipLF=false;
 const decoder=new TextDecoder();
 function line(s){
  if(s===''){
   if(event==='estado' && data.length){
    try{const state=normalizeState(JSON.parse(data.join('\n'))); state?onState(state):onInvalid()}catch{onInvalid()}
   }
   event='';data=[];size=0;return;
  }
  if(s.startsWith(':')){
   onActivity({kind:'comment',comment:s.slice(1).trim()});
   return;
  }
  const i=s.indexOf(':');const field=i<0?s:s.slice(0,i);let value=i<0?'':s.slice(i+1);if(value.startsWith(' '))value=value.slice(1);
  size+=s.length;if(size>max)throw Error('Evento SSE demasiado grande');
  if(field==='event')event=value;else if(field==='data')data.push(value);
 }
 return {push(chunk){
  onActivity({kind:'bytes'});
  const str=typeof chunk==='string'?chunk:decoder.decode(chunk,{stream:true});
  for(const ch of str){
   if(skipLF){skipLF=false;if(ch==='\n')continue}
   if(ch==='\r'||ch==='\n'){line(buffer);buffer='';skipLF=ch==='\r'}
   else {buffer+=ch;if(buffer.length>max)throw Error('Línea SSE demasiado grande')}
  }
 }};
}
