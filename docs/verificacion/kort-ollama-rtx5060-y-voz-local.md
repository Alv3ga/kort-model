# Verificación · Ollama RTX 5060 8 GB + contrato de voz local

Rama de trabajo: derivada de `cursor/kort-acer-unificado-v0-ee29` (PR #18). Sin tocar sync Acer–Pixel ni OAuth (`GB-46`).

## Matriz de ejecución

| Entorno | Comando | Red | Ollama | Uso |
|---------|---------|-----|--------|-----|
| CI / desarrollo | `node scripts/benchmark-ollama-acer.mjs --mock` | No | No | Determinista, JSON + precisión simulada |
| Acer (RTX 5060 8 GB) | `node scripts/benchmark-ollama-acer.mjs --endpoint http://127.0.0.1:11434 --models qwen2.5:7b,qwen3:8b,llama3.1:8b` | Solo loopback | Sí | TTFT, tokens/s, JSON real |
| Seco (sin escribir) | Añadir `--no-write` | Según modo | Según modo | Salida JSON por stdout |

Variables:

- `KORT_BENCHMARK_MODELS` — lista coma-separada (sustituye `--models`).
- `--out` — directorio de reportes (por defecto `docs/verificacion/out-benchmark-acer/`).

## Qué evalúa el benchmark

1. **Latencia**: TTFT, tokens/segundo (estimación en vivo), latencia total.
2. **Founder (5 preguntas ejecutivas)**: alineación de JSON estructurado con `answerExperienceQuestion` (abstención y `requiresHumanAuthorization: true`).
3. **Personal Assistant**: clasificación de modos `focus` / `rest` / `available` vía prompts de modo.
4. **Presupuesto 8 GB VRAM**: modelos 7B–8B recomendados; notas de `num_ctx` y cuantización.

Reportes: `benchmark-acer-<timestamp>.json` y `.md` en el directorio `--out`.

## Contrato de voz local (`src/voice-contract/`)

Estados: `idle`, `listening`, `transcribing`, `thinking`, `speaking`, `muted`, `error`.

Política por defecto:

- Sin exfiltración de audio a la nube (`allowCloudAudio: false`).
- Retención efímera del buffer (`ephemeralRetentionMs: 0`).
- Solo push-to-talk (`pushToTalkOnly: true`).
- Confirmación humana obligatoria para acciones con efecto externo.

Adaptadores:

- `LocalSttAdapter` / `LocalTtsAdapter` (locales).
- `createMockLocalSttAdapter` / `createMockLocalTtsAdapter` — deterministas para CI (`kort-mock:<utteranceId>`).

Integración Founder: `routeVoiceTranscript(transcript, status)` enruta las cinco preguntas ejecutivas y los modos del asistente sin llamadas en la nube.

## Tests

```bash
node --test tests/benchmark-ollama-acer.test.mjs tests/voice-contract.test.mjs
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
node scripts/benchmark-ollama-acer.mjs --mock
```

## Seguridad (repo público)

- Fixtures 100 % sintéticos (proyectos Founder, Kort, Demo ficticios).
- Cero rutas locales privadas ni datos personales en código nuevo.
- Benchmark en vivo limitado a `http://127.0.0.1:11434` (misma regla que `ollama-client.mjs`).