# Kort Director · Founder

Start the local scoped service with `node scripts/kort-founder.mjs` on Acer. It uses Kort's existing pinned Ollama provider with qwen3.5:4b, no memory access, no actions, no external fallback. It listens only on 127.0.0.1:8795; a distinct credential resides in the user's .kort-founder-director directory outside the repo. Do not copy the personal profile credential. Do not expose this port via Funnel or the LAN.

Founder connects through its server-side adapter with --enable-kort, never from browser JS. The authenticated /founder/turn route accepts a bounded text, project summary and up to four previous messages, and returns a non-authoritative text receipt. /founder/health confirms only the scoped protocol, not model availability. Personal /memoria, /sesion, /conversar and /observador are denied. Unauthorized, malformed, redirected and unavailable calls fail closed. Founder retains all mission gates, execution and session persistence.

Run `node --test tests/founder-director.test.mjs tests/local-server.test.mjs tests/ollama-client.test.mjs`. Physical Acer validation requires a real local Ollama model and the paired Founder draft. No access to sealed datasets or new training.
