# Kort Director · Founder

Start the local scoped service with `node scripts/kort-founder.mjs` on Acer. It uses Kort's existing pinned Ollama provider with qwen3.5:4b, no memory access, no actions, no external fallback. It listens only on 127.0.0.1:8795; a distinct credential resides in the user's .kort-founder-director directory outside the repo. Do not copy the personal profile credential. Do not expose this port via Funnel or the LAN.

Founder connects through its server-side adapter with --enable-kort, never from browser JS. The authenticated /founder/turn route accepts a bounded text, project summary and up to four previous messages, and returns a non-authoritative text receipt. /founder/health keeps `ok`, `protocol` and `scope`, and adds a minimal observed engine/Ollama summary. /founder/engines returns the dynamic engine registry crossed with real Ollama `/api/tags` results. If Ollama does not answer, both routes fail closed with `ollama_status: "UNAVAILABLE"` and an empty installed list. Personal /memoria, /sesion, /conversar and /observador are denied. Unauthorized, malformed, redirected and unavailable calls fail closed. Founder retains all mission gates, execution and session persistence.

The experimental engine `e08-p2-qwen3.5-4b-qlora-attempt4` stays `status: "experimental"`, `promotion_eligible: false`, `verdict: "NO-GO"` and never receives production traffic.

## JSON contracts

`GET /founder/health` (Bearer required):

```json
{
  "ok": true,
  "protocol": "kort.founder.director.v1",
  "scope": "founder-director",
  "ollama_status": "AVAILABLE",
  "observed_at": "2026-12-22T11:00:00.000Z",
  "active_engine": "qwen3.5:4b",
  "installed_count": 1,
  "hardware_profile": "rtx_5060_8gb",
  "vram_ceiling_gb": 7.5,
  "quarantine": {
    "engine_id": "e08-p2-qwen3.5-4b-qlora-attempt4",
    "status": "experimental",
    "promotion_eligible": false,
    "founder_gate_status": "REQUIRED",
    "production_traffic": false,
    "verdict": "NO-GO"
  }
}
```

`GET /founder/engines` adds `engines[]` and `installed_models[]` with size, modification time and RTX 5060 8 GB compatibility (`<= 7.5` GB). When Ollama is down, `ollama_status` is `UNAVAILABLE`, `installed_models` is `[]` and `active_engine` is `null`.

`POST /founder/turn` remains:

```json
{
  "ok": true,
  "protocol": "kort.founder.director.v1",
  "source": "KORT_LOCAL",
  "model": "qwen3.5:4b",
  "reply": "…",
  "authoritative": false
}
```

Run `node --test tests/founder-director.test.mjs tests/founder-engines.test.mjs tests/dynamic-engine-registry.test.mjs tests/local-server.test.mjs tests/ollama-client.test.mjs`. Physical Acer validation requires a real local Ollama model and the paired Founder draft. No access to sealed datasets or new training.
