# Kort Universal Model Matrix (`KORT_UNIVERSAL_MODEL_MATRIX.md`)

Evaluación de viabilidad sobre hardware real y perfiles de **Kort Universal** (`src/intelligence/universal-runtime-profile.mjs`). **No se ha descargado ningún modelo nuevo ni se ha modificado Ollama productivo.**

## 1. Perfiles de ejecución

| Perfil | Hardware objetivo | VRAM / RAM | Estrategia local sin nube | Estado actual |
|---|---|---|---|---|
| **Lite** | Windows CPU-only (8 GB RAM), equipos modestos, móvil futuro | 0 GB VRAM / ≤ 8 GB RAM | Núcleo Tier 0 (< 80 MB RAM) + modelo compacto 0.8B–2B (`keep_alive: 0`, `num_gpu: 0`) | Arquitectura definida; `Qwen3.5-0.8B` evaluado en Colab (no promovido aún) |
| **Standard** | Ordenadores personales (16 GB RAM, iGPU) | iGPU / 16 GB RAM | `qwen3.5:4b` (3.3 GB) + RAG FTS5 + `hybrid-reasoner` + herramientas deterministas | Modelo diario vigente en Acer |
| **Advanced** | Acer RTX 5060 Laptop (8 GB VRAM, 32 GB RAM) | 8 GB VRAM | `qwen3.5:4b` diario (~71 tok/s), `qwen3:8b` / `qwen3.5:9b` / `ministral-3:8b` / `gemma3:4b` (OCR) bajo demanda con `keep_alive: 0` | `qwen3.5:4b` y `qwen3:8b` verificados físicamente; `qwen3.5:9b` y `ministral-3:8b` ya presentes en Ollama, pendientes de benchmark |

## 2. Comparativa de modelos candidatos

| Modelo | Licencia | Tamaño Ollama / HF | Disponible localmente en Acer | Rol recomendado | Riesgo / Nota |
|---|---|---|---|---|---|
| `Qwen/Qwen3.5-0.8B` | Apache-2.0 | ~1.75 GB FP16 | No en Ollama (solo HF en Colab) | Laboratorio Lite / móvil (tras SFT corregido) | Base v1: `0/22` esquema JSON sin schema en system prompt |
| `Qwen/Qwen3.5-2B` | Apache-2.0 | ~4 GB FP16 | No descargado | Candidato Lite superior si 0.8B no alcanza esquema JSON | Requiere autorización de descarga |
| `qwen3.5:4b` | Apache-2.0 | **3.3 GB** | **Sí** | **Principal diario (Standard / Advanced)** | **100% Nivel F** en ablación V5 (`449 ms` p50, `71 tok/s`) |
| `qwen3:8b` | Apache-2.0 | **5.2 GB** | **Sí** | Razonamiento bajo demanda | En ablación V5 cayó `-9.1%` vs `4b` (`REJECT_AND_ROLLBACK`) |
| `qwen3.5:9b` | Apache-2.0 | **6.6 GB** | **Sí** *(en Ollama)* | Candidato Advanced bajo demanda | Justo en 8 GB VRAM (requiere descarga previa de cualquier otro modelo) |
| `ministral-3:8b` | Apache-2.0 | **6.0 GB** | **Sí** *(en Ollama)* | Candidato europeo (ES/EN/FR/NL) | Pendiente de benchmark comparativo físico en Acer |
| `gemma3:4b` | Gemma ToU | **3.3 GB** | **Sí** | OCR local bajo demanda (verificado RTX 5060) | Revisar términos antes de redistribución comercial |

- **Estrategia móvil (Pixel 10):** sin LLM continuo en segundo plano; guarda de batería/temperatura y sincronización cifrada opcional. **No** se inicia app Android en esta misión; pendiente de prueba física.
- **Independencia de proveedor:** cualquier modelo es intercambiable mientras conserve invariancia SHA-256 de memoria e identidad de Kort.
