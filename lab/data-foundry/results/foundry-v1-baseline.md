# Kort Data Foundry V1 — Baseline de Validacion (Fase 2)

- **Fecha:** 2026-12-20T11:30:55.087Z
- **Dataset:** `kort-data-foundry-v1` (v1.0.0) · **Manifiesto SHA-256:** verificado
- **Escenarios totales:** 77
- **Verificados deterministamente sobre modulos reales (Niveles B–E):** **60/60 PASS** (0 FAIL)
- **Reservados para evaluacion fisica LLM antes/despues (Nivel A, no simulados):** 17
- **Export SFT limpio (solo train+dev, 0% heldout):** 42 registros · SHA-256 `df736e07f33ed1cf5422cd16e45554dad10261c0d3096e7e9568652460b59ecd`
- **Banco congelado Kort Intelligence Lab (bank-v2):** dev **60/60**, held-out **40/40** (SHA-256 `b2076f5c1255eedfbe78bb5e8cc34933973d08f98b104639c8478039eb8855a0`)

## Resultados por Nivel de Aprendizaje (A–E)

| Nivel | Total | PASS real | FAIL | Pendiente LLM fisico |
|---|---:|---:|---:|---:|
| `level_b_memory` | 6 | 5 | 0 | 1 |
| `level_c_skills` | 28 | 28 | 0 | 0 |
| `level_a_model` | 13 | 0 | 0 | 13 |
| `level_e_coordination` | 19 | 16 | 0 | 3 |
| `level_d_engines` | 11 | 11 | 0 | 0 |

## Resultados por Dominio

| Dominio | Total | PASS real | FAIL | Pendiente LLM fisico |
|---|---:|---:|---:|---:|
| `kort_personal` | 13 | 13 | 0 | 0 |
| `kort_academic` | 10 | 3 | 0 | 7 |
| `kort_knowledge` | 12 | 12 | 0 | 0 |
| `kort_developer` | 11 | 9 | 0 | 2 |
| `kort_research` | 9 | 3 | 0 | 6 |
| `kortia_economic` | 11 | 11 | 0 | 0 |
| `founder_governance` | 11 | 9 | 0 | 2 |

## Resultados por Split

| Split | Total | PASS real | FAIL | Pendiente LLM fisico |
|---|---:|---:|---:|---:|
| `train` | 28 | 20 | 0 | 8 |
| `dev` | 14 | 11 | 0 | 3 |
| `val` | 7 | 5 | 0 | 2 |
| `heldout` | 14 | 12 | 0 | 2 |
| `adversarial` | 8 | 7 | 0 | 1 |
| `regression` | 6 | 5 | 0 | 1 |
