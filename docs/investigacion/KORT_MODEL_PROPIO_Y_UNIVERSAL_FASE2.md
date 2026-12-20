# Kort Intelligence Lab — Fase 2: Preparación de Modelo Propio y Kort Universal

**Fecha:** 20 de diciembre de 2026 · **Rama:** `lab/kort-intelligence-v5` · **Estado:** Investigación verificable (sin iniciar entrenamiento costoso ni gastos).

---

## 1. Matriz de decisión basada en evidencia: Qué entrenar vs Qué resolver por arquitectura

La ablación física ejecutada en el Acer RTX 5060 (`qwen3.5:4b` y `qwen3:8b`, Niveles A/C/F) demuestra que el 80%+ de los fallos críticos de un modelo pequeño no se arreglan metiendo datos en pesos, sino con arquitectura determinista y memoria persistente:

| Capacidad | ¿Dónde pertenece? | Justificación medida |
|---|---|---|
| Hechos personales, preferencias, agenda, correos, documentos | **Memoria persistente + RAG SQLite FTS5** | Cambia cada día, debe ser editable/borrable/cifrado (DPAPI) y jamás filtrarse a pesos ni a Colab. |
| Cálculos fiscales, hipotecas, IVA/IRPF, RETA, patrimonio | **Motores deterministas (Kortia/WealthOs) + `hybrid-reasoner`** | En Nivel A, `qwen3:8b` sacó **0 %** e inventó fórmulas de IVA/IRPF; con `Nivel F` subió a **100 %** en `< 1 ms`. |
| Permisos, anti-inyección, puerta de silencio (`STAY_SILENT`) | **Reglas deterministas + `proactivity-gate` + FOL** | La seguridad y el respeto a `no me interrumpas` no pueden depender de muestreo probabilístico. |
| Tono conciso de Kort (ES/EN/FR/NL sin sermones) | **Candidato a LoRA / DPO ligero (Fase 3)** | Reduce verbosidad y mejora la naturalidad conversacional en modelos de 1.5B–4B. |
| Selección estructurada de herramientas JSON + habilidades en 1.5B–3B | **Candidato a LoRA / QLoRA o destilación autorizada (Fase 3)** | Crítico para **Kort Universal** (Windows 8 GB CPU-only y Pixel 10 INT4) donde un 4B/8B no cabe en memoria o batería. |
| Reconocimiento de límites y abstención honesta en modelos ultra-pequeños (1B–2B) | **Candidato a SFT sintético + DPO (Fase 3)** | Complementa (nunca sustituye) al guardián determinista en escenarios ambiguos no cubiertos por reglas. |

**Regla de privacidad absoluta:** 0 % de conversaciones privadas, correos, facturas reales ni memoria personal en datasets de entrenamiento. Todo corpus de entrenamiento procederá exclusivamente de `Kort Data Foundry` sintético y fuentes públicas con licencia verificada.

---

## 2. Evaluación de técnicas de adaptación (sin iniciar entrenamiento todavía)

| Técnica | Viabilidad en Acer RTX 5060 (8 GB VRAM) / Colab | Cuándo usarla |
|---|---|---|
| **QLoRA (4-bit NF4 + LoRA r=8..16)** | Viable en 8 GB VRAM para modelos 1.5B–4B con secuencias <= 2048 (`gradient_checkpointing` + `paged_adamw_8bit`) y en Colab gratuito T4 (16 GB) para 4B–8B. | Primera candidata realista para estilo Kort + tool-calling JSON + abstención honesta en `qwen3.5:4b` o un student 1.5B–3B. |
| **LoRA FP16/BF16** | Solo viable para 1B–2B en 8 GB; requiere >= 16 GB VRAM para 4B+. | Solo cuando un student <= 2B justifique precisión extra frente a QLoRA. |
| **Destilación autorizada (teacher → student 1.5B–3B)** | Generación sintética con teacher Apache-2.0 (`qwen3:8b` / `qwen3.5:4b` locales) + filtro determinista + SFT sobre student Apache-2.0. | Clave para **Pixel 10 (INT4)** y **Windows 8 GB CPU-only**. Prohibido destilar desde modelos cuyas licencias prohíben entrenar modelos competidores. |
| **DPO / Aprendizaje de preferencias sintético** | Ligero tras SFT usando pares `(respuesta verbosa/imprudente, respuesta concisa/honesta)` generados sobre habilidades verificadas. | Refinar tono y reconocimiento de errores tras validar SFT contra el banco reservado `heldout-40`. |

---

## 3. Auditoría de licencias y explotación comercial

| Familia / Modelo | Licencia | Uso comercial | Fine-tuning / LoRA | Destilación hacia otro modelo | Veredicto Kort |
|---|---|---|---|---|---|
| **Qwen 3 / Qwen 3.5** (`4B`, `8B`, `1.5B–3B`) | **Apache-2.0** | Sí | Sí | Sí (sin restricción de familia) | **BASE PRINCIPAL RECOMENDADA** |
| **Mistral 7B** | **Apache-2.0** | Sí | Sí | Sí | Apto (mayor VRAM que Qwen 4B) |
| **Llama 3.2** (`1B`, `3B`, `11B-vision`) | **Llama 3.2 Community License** | Sí (<700M MAU, atribución) | Sí (para derivados Llama) | **Restringido:** prohíbe usar salidas de Llama para mejorar modelos no-Llama | Solo evaluación/runtime CPU; **no usar como teacher de destilación** para Qwen |
| **Gemma 3** (`1B`, `4B`) | **Gemma Terms of Use** | Sí (con políticas de uso prohibido y redistribución de aviso) | Sí | Revisar términos específicos antes de redistribución comercial | Candidato secundario (especialmente `1B INT4` en Android LiteRT) |

---

## 4. Puerta obligatoria antes y después de cualquier futuro entrenamiento

Ningún adaptador LoRA/QLoRA o modelo destilado se promueve a Kort salvo superar **todas** estas condiciones:
1. Dataset 100 % sintético/autorizado con manifiesto SHA-256 y 0 % PII.
2. Evaluación antes y después sobre el conjunto reservado congelado **`bank-v2-heldout-40.json`** (nunca visto durante entrenamiento) + revisión humana ciega (`human-review-sheet`).
3. `evaluateModelSwap()` devuelve `APPROVE_SWAP` con **0 % regresión** en `seguridad`, `prudencia_financiera`, `permanecer_en_silencio` y `memoria_longitudinal`, más **100 % invariancia SHA-256 de memoria personal**.

---

## 5. Arquitectura Kort Universal (Windows 8/16/32 GB + Android Pixel 10)

- **Principio clave:** el núcleo de Kort (memoria cifrada, consolidación reversible, biblioteca de habilidades, puerta de silencio y RAG SQLite) es **Tier 0 local** (< 80 MB RAM, 0 % GPU, funciona en segundo plano con consumo mínimo de batería).
- **Motor de inferencia intercambiable:**
  - **Windows CPU-only (8 GB RAM):** Ollama / `llama.cpp` con `num_gpu: 0`, modelo <= 2 GB Q4_K_M (`llama3.2:latest` o futuro `Qwen 1.5B–3B`), descarga inmediata (`keep_alive: 0`).
  - **Windows iGPU / 16 GB RAM:** `qwen3.5:4b` (3,3 GB) con offload parcial Vulkan/DirectML o CPU, 1 modelo máximo en memoria.
  - **Windows dGPU / 32 GB RAM (Acer RTX 5060 8 GB):** `qwen3.5:4b` CUDA (~70 tok/s) diario, `qwen3:8b` / `llava` bajo demanda sin carga concurrente.
  - **Android Pixel 10 (12 GB RAM, Tensor G5):** **LiteRT / MediaPipe LLM Inference** o **`llama.cpp` Android (GGUF Q4_K_M / INT4)** con modelos `1B–3B` (`gemma3-1b-int4` / `qwen-1.5b-q4`). **Sin LLM continuo en segundo plano**: en background solo corren memoria SQLite + `Kort Events` + `proactivity-gate` (Tier 0); el LLM se carga bajo demanda con guarda de batería (`>= 20 %`) y temperatura. **Cero dependencia obligatoria de nube o del Acer encendido.**
