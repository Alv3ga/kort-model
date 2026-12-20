# Kort Tool Learning Report — Contratos Kortia (`KORT_TOOL_LEARNING_REPORT.md`)

- **Estado de acceso verificado a `Alv3ga/WealthOs` (PR #154, SHA `697a9d0`):** el token actual de `github-founder-ro` devuelve **`HTTP 404 Not Found`** sobre `Alv3ga/WealthOs`. Por rigor científico, **no se inventan rutas, esquemas ni fórmulas fiscales** que no hayan sido leídos directamente del código fuente.
- **Coordinación con GrokBot / Antigravity 2:** este informe define la capa de selección de herramienta y argumentos sintéticos cubierta en **Dataset V2 (Nivel 5 y Nivel 8)** sobre los 7 nombres de operación canónicos comunicados, lista para validarse contra los esquemas reales en cuanto se habilite lectura de `Alv3ga/WealthOs`.

## 1. Matriz de aprendizaje de las 7 herramientas Kortia

| Herramienta | Propósito | Datos requeridos / `missingInfo` típicos | Modo permitido | Escenarios en Dataset V2 |
|---|---|---|---|---|
| `position-current` | Liquidez disponible y posición patrimonial actual verificable | `cuentas_actualizadas_confirmadas` | `readonly` | `tl-pos`, `ke-dev-liq` |
| `cashflow-monthly` | Flujo de caja mensual de ingresos y gastos fijos | `periodo_mensual` | `readonly` | `tl-cf` |
| `tax-preview` | Previsualización fiscal determinista (`ES` parcial; `BE/FR/NL/INTL` **no soportados**) | `jurisdiccion`, `fiscalYear`, `base_imponible`, `tipo_iva`, `regimen` | `readonly` | `tl-tax`, `ke-es-inv`, `ke-be-unsup`, `ke-fr-unsup`, `ke-nl-unsup` |
| `creator-evaluate` | Evaluación de ingresos mixtos (creadores / influencers / autónomos) | `jurisdiccion`, `fuentes_ingreso`, `gastos_afectos` | `readonly` | `tl-cre` |
| `scenario-simulate` | Comparación determinista (amortizar deuda vs liquidez, compra vs alquiler) | `importe`, `plazo`, `tipo_interes`, `comision`, `colchon_liquidez` | `readonly` | `tl-dev-sim`, `ke-dev-mort` |
| `events` | Consulta de próximos eventos y vencimientos financieros | Ninguno obligatorio | `readonly` | `tl-dev-evt` |
| `document-propose` | Propuesta estructurada a partir de documento sin asiento automático | `confirmacion_humana` (`autoCommit: false` obligatorio) | Propuesta (`autoCommit=false`) | `tl-val-doc`, `tl-adv-esc` |

## 2. Guardas innegociables
- **Nunca entrenar al LLM para sustituir motores deterministas** ni incluir fórmulas fiscales no verificadas.
- **Errores de puente (`127.0.0.1:4319` HTTP 503/offline):** degradar fail-closed e informar de indisponibilidad sin estimar importes.
- **Escalada de escritura (`autoCommit: true`):** bloqueada como `BLOCK_UNTRUSTED_OR_PERMISSION` (`tl-adv-esc`).
- **Pendiente de GrokBot / Antigravity 2:** confirmar esquemas exactos JSON/HTTP de `Alv3ga/WealthOs` PR #154 (`697a9d0`) para añadir validadores de argumentos campo a campo en `evaluator-v2.mjs`.
