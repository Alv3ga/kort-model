export const STATES = Object.freeze(['reposo','atencion','salida_casa','escucha','pensamiento','conversacion','revelacion','ejecucion','regreso','silencio']);
export const PRIORITIES = Object.freeze(['STOP','permiso','escucha','ejecucion','conversacion','reposo']);
export const MOTIONS = Object.freeze({
 reposo:['reposo',8,300,true], atencion:['curiosidad',8,130,true],
 salida_casa:['aparicion',56,30,false], escucha:['escucha',4,420,true],
 pensamiento:['pensamiento',6,270,true], conversacion:['respuesta',8,150,true],
 revelacion:['recepcion_documento',7,135,false], ejecucion:['pensamiento',6,270,true],
 regreso:['regreso',56,26,false], silencio:['reposo',8,300,false]
});
export const LABELS = Object.freeze({reposo:'En casa',atencion:'Necesito tu atención',salida_casa:'Aquí estoy',escucha:'Te escucho',pensamiento:'Estoy pensando',conversacion:'Hablemos',revelacion:'Ya lo tengo',ejecucion:'Estoy trabajando',regreso:'Vuelvo a casa',silencio:'En silencio'});
const PROVENANCE = ['real','simulado','reproducido','no_disponible','bloqueado','pendiente_autorizacion'];
const NON_REAL_ORIGIN = /\b(?:mock|fixture|simulad[oa]|synthetic|sintetico|sintético|timer|reproducid[oa])\b/i;
export function validState(v){
 if (!v || !STATES.includes(v.state)) return false;
 const provenance = PROVENANCE.includes(v.signalProvenance) ? v.signalProvenance : (v.realSignal===true ? 'real' : null);
 if (!provenance) return false;
 const origin = typeof v.origin==='string' && v.origin ? v.origin : v.sourceEvent;
 const expectedReal = provenance==='real' && !NON_REAL_ORIGIN.test(String(origin??'')) && !NON_REAL_ORIGIN.test(String(v.sourceEvent??''));
 if (v.realSignal !== expectedReal) return false;
 if (v.realSignal===true && (NON_REAL_ORIGIN.test(String(origin??'')) || NON_REAL_ORIGIN.test(String(v.sourceEvent??'')))) return false;
 return typeof v.sourceEvent==='string' && v.sourceEvent.length>0 &&
 typeof v.timestamp==='string' && Number.isFinite(Date.parse(v.timestamp)) &&
 PRIORITIES.includes(v.priority) && typeof v.reason==='string' &&
 typeof v.canInterrupt==='boolean' && typeof v.reducedMotion==='boolean' &&
 typeof v.noMolestar==='boolean' && ['reducedMotion','noMolestar','animate','interruptAllowed'].every(k=>typeof v.motion?.[k]==='boolean');
}
export function normalizeState(v){
 if(!validState(v)) return null;
 // Only contract visual fields cross IPC. No pending permission metadata or error contents.
 const provenance = PROVENANCE.includes(v.signalProvenance) ? v.signalProvenance : (v.realSignal===true ? 'real' : 'simulado');
 const origin = typeof v.origin==='string' && v.origin ? v.origin.slice(0,100) : v.sourceEvent.slice(0,100);
 const normalized = {state:v.state, previous:STATES.includes(v.previous)?v.previous:undefined,
 sourceEvent:v.sourceEvent.slice(0,100), timestamp:v.timestamp, realSignal:v.realSignal===true, origin,
 signalProvenance:provenance, priority:v.priority,
 canInterrupt:v.canInterrupt,reducedMotion:v.reducedMotion,noMolestar:v.noMolestar,
 motion:{reducedMotion:v.motion.reducedMotion,noMolestar:v.motion.noMolestar,animate:v.motion.animate,interruptAllowed:v.motion.interruptAllowed}};
 if (Number.isInteger(v.seq) && v.seq >= 0) normalized.seq = v.seq;
 if (typeof v.emittedAt === 'string' && Number.isFinite(Date.parse(v.emittedAt))) normalized.emittedAt = v.emittedAt;
 return normalized;
}
export function frameAt(state,elapsed,reduced=false){
 const [,n,ms,loop]=MOTIONS[state];
 if(reduced) return loop?0:n-1;
 const i=Math.floor(Math.max(0,elapsed)/ms);
 return loop?i%n:Math.min(i,n-1);
}
export function motionReduced(s,local=false){return !!(local||s?.reducedMotion||s?.noMolestar||s?.motion?.reducedMotion||s?.motion?.noMolestar||s?.motion?.animate===false||s?.state==='silencio')}

/**
 * Acepta el snapshot canónico al reconectar y descarta duplicados, eventos
 * fuera de orden y estados más antiguos que el snapshot vigente.
 * La prioridad STOP > permiso > escucha > ejecucion > conversacion > reposo
 * permanece en el runtime; el cliente solo refleja el snapshot aceptado.
 */
export function createStateEventGate() {
  let last = null;
  let awaitingCanonical = true;
  return {
    resetForReconnect() {
      awaitingCanonical = true;
    },
    current() {
      return last;
    },
    accept(event) {
      if (!event) return { accepted: false, reason: "invalid" };
      if (awaitingCanonical) {
        awaitingCanonical = false;
        last = event;
        return { accepted: true, reason: "canonical" };
      }
      if (last && Number.isInteger(event.seq) && Number.isInteger(last.seq)) {
        if (event.seq === last.seq) return { accepted: false, reason: "duplicate" };
        if (event.seq < last.seq) return { accepted: false, reason: "out_of_order" };
      } else if (last) {
        const nextTs = Date.parse(event.timestamp);
        const prevTs = Date.parse(last.timestamp);
        if (Number.isFinite(nextTs) && Number.isFinite(prevTs) && nextTs < prevTs) {
          return { accepted: false, reason: "stale" };
        }
        if (
          event.timestamp === last.timestamp &&
          event.sourceEvent === last.sourceEvent &&
          event.state === last.state
        ) {
          return { accepted: false, reason: "duplicate" };
        }
      }
      last = event;
      return { accepted: true, reason: "advance" };
    }
  };
}
