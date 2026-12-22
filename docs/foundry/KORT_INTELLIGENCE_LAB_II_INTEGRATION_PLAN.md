# Fase 7 — Plan de Integración Inmediata en Kort Desktop y Kortia (Sin Esperar Entrenamiento)

> **Regla estricta:** no promover automáticamente ningún adaptador experimental ni fusionar a `main`. Todas las mejoras siguientes son deterministas, auditables, reversibles y aplicables de inmediato sobre la candidata actual.

## 1. Mejoras inmediatas aplicables hoy (0 CCU, sin esperar QLoRA)

1. **Reparador determinista y validador de catálogo cerrado E08 v3 (`tool-catalog-v3.mjs`):**
   - **Problema real observado en Acer RTX 5060:** `qwen3.5:4b` falla argumentos por formato (`DD/MM/YYYY` en lugar de `YYYY-MM-DD`, nombre de país en lugar de código ISO `ES/BE/FR/NL`, `fiscalYear` como string, claves extra).
   - **Cambio incremental:** integrar `repairToolArgsDeterministic()` + `validateE08V3Decision()` como capa pre-ejecución en el router de Kort Desktop.
   - **Regresión:** suite `tests/kort-intelligence-lab-2.test.mjs` (108/108 casos de reparación + bloqueo fail-closed de herramientas prohibidas).
2. **Desambiguación anti-sobre-abstención en prompt de sistema:**
   - **Problema real observado:** `qwen3.5:4b` se abstiene erróneamente en `email_draft_local` (confundiéndolo con envío), `memory_write` explícito y `calendar_read` con fechas de 2027 (confundiéndolo con el enum `fiscalYear: [2025, 2026]`).
   - **Cambio incremental:** añadir reglas explícitas por herramienta en el prompt del router diferenciando borradores locales (`sent=false`) de envíos externos, y fechas de calendario de ejercicios fiscales.
3. **Separación de memoria persistente con historial y tombstones (E09):**
   - **Cambio incremental:** incorporar bandera explícita de conflicto (`conflict: true`) cuando dos sesiones aportan valores distintos para un mismo tema (obligando a pedir confirmación humana) y tombstone duro en `memory_forget` para garantizar 0 fugas tras reinicio.
4. **Política determinista de silencio y proactividad (E10):**
   - **Cambio incremental:** aplicar la guarda de horario silencioso (`quietHours`) y urgencia nula (`urgency === "none"`) antes de cualquier notificación proactiva, manteniendo tasa de intrusión falsa en `0%` y cero efectos secundarios externos.
5. **Pipeline de voz local co-residente (E11 — Stack A / Stack C):**
   - **Cambio incremental:** configurar `Silero VAD v5` (CPU, <2 ms) para barge-in inmediato + `Piper ONNX` (incluyendo `nl_BE`) como baseline 0-VRAM para los 4 idiomas, evitando bloquearse por la falta de neerlandés en Kokoro-82M.
6. **Conversor genérico de defectos UX (`ux-defect-converter.mjs`):**
   - **Cambio incremental:** usar el conversor agnóstico a proveedor para transformar hallazgos de Chromium, Playwright, Antigravity y QA humano en casos sintéticos de regresión con guarda PII automática (Skydiv queda retirado).

## 2. Próxima corrida física en GPU del Acer (cuando M07/M09 liberen la RTX 5060)

1. Ejecutar inferencia local de `qwen3.5:4b` en Ollama sobre `e08/datasets/v3/test_blind.jsonl` (120 casos ciegos) comparando **Régimen 1 (Base)** vs **Régimen 2 (Prompt+Catálogo)** vs **Régimen 2 + Reparador Determinista E08 v3** (0 CCU).
2. Ejecutar benchmark físico de voz local E11 en `venv-voice` del Acer sobre `e11-voice-scenarios.json` (Stack A vs Stack C).
3. Solo si Alberto verifica el saldo CCU de Google AI Pro en Colab (`isAccountVerified: true`), ejecutar el piloto pequeño (128 ejemplos) en `notebooks/e08_v3_qwen35_4b_qlora_pilot.ipynb` y comparar los 4 regímenes sobre `test_blind.jsonl`, desconectando el runtime con `unassign()` al cerrar.
