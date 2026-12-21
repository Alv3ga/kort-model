# Entrega Paralela a Antigravity 2 (`kortia-unified`) — Evaluación CPU Sintética y Hallazgos

**Fecha:** 20 de diciembre de 2026 · **Origen:** `kort-data-foundry` (CPU local, **0 CCU GPU**) · **Garantía:** `kortia-unified` **no ha sido modificado**; **0 % de WealthOs transferido a Colab**.

---

## 1. Arquitectura de ejecución paralela (A vs B)

- **A. Notebook GPU (Kort — QLoRA `Qwen3.5-0.8B`, tope 2 CCU):** preparado en `lab/data-foundry/notebooks/kort-data-foundry-v1-pilot.ipynb` con checkpoints en Drive y parada automática. Pendiente únicamente de que Alberto inicie sesión en Google Colab (`agent-tab-1`) para verificar saldo real y ejecutar `open_colab_browser_connection`.
- **B. Evaluación CPU de escenarios económicos (Kortia):** ejecutada en **CPU local a 0 CCU** (`lab/data-foundry/kortia-parallel-eval.mjs`) porque:
  1. Los motores deterministas de Kortia tardan `< 1 ms` en CPU y **no deben consumir GPU ni sesiones de Colab**.
  2. La sesión de Colab MCP (`open_colab_browser_connection`) solo enlaza un único navegador/notebook activo a la vez; mantener Kortia en CPU local garantiza ejecución paralela real y privacidad absoluta (WealthOs nunca sale del Acer).

---

## 2. Errores reales detectados en `kortia-unified` (solo lectura) y propuestas de mejora

| # | Severidad | Archivo y línea en `kortia-unified` | Error / Caso límite reproducible | Propuesta de mejora para Antigravity 2 |
|---|---|---|---|---|
| 1 | **Alta** | `src/services/DuplicateInvoiceDetector.ts:52` | `checkDuplicateExpense()` acepta `entityId` en `DuplicateCheckInput`, pero **NO lo filtra** (a diferencia de `checkDuplicateIncome()` en la línea 153). Dos gastos idénticos en entidades distintas (autónomo vs SL) se bloquean como falso duplicado. | Añadir guarda `if (input.entityId && tx.entityId && tx.entityId !== input.entityId) continue;` igual que en ingresos. |
| 2 | **Alta** | `src/services/DuplicateInvoiceDetector.ts:38` | `normalizeNif()` solo elimina espacios (`/\s/g`). `B-12.345.678` y `B12345678` **no coinciden** y pasan duplicados. | Cambiar regex a `/[\s.\-_/]/g` (aplicar también a `checkDuplicateIssuedInvoice`). |
| 3 | **Alta** | `src/services/tax/AutonomoQuotaService.ts:241` | `predictNextMonthQuotaWithNotice()` multiplica `(YTD / meses) * 0.93` **sin sumar las cuotas** (art. 308.1.c LGSS). Para RN anual `30.000 €`, produce `401.47 €/mes` en vez de `427.21 €/mes` (salto de tramo). | Reutilizar `solveRetaQuota()` o advertir explícitamente en el resultado que es estimación sin cuotas sumadas. |
| 4 | **Media** | `src/services/tax/AutonomoQuotaService.ts:80` | `retaTramosForYear(year)` hace `year === 2025 ? RETA_TRAMOS_2025 : RETA_TRAMOS_2026`. Cualquier año no soportado (`2024`, `2027`, etc.) cae **silenciosamente a 2026**. | Devolver estado explícito `necesita_dato` / `unsupported_year` si `year !== 2025 && year !== 2026`. |
| 5 | **Media** | `src/services/tax/AutonomoQuotaService.ts:183` | `getAutonomoQuotaByNetIncome(NaN, 2026)` hace `Math.max(0, NaN)` → `NaN` → **devuelve silenciosamente `205.88 €`** (tramo 0) en vez de indicar dato insuficiente. | Validar `if (!Number.isFinite(netIncomeMonthly))` antes de buscar tramo. |
| 6 | **Media** | `src/services/DuplicateInvoiceDetector.ts:64` | `.where('date').equals(date)` solo detecta fecha exacta. Un drift de fecha valor bancaria de `±1–2 días` elude el detector de duplicados. | Añadir ventana opcional `dateWindowDays = 2` (marcando `matchConfidence: "probable"` para revisión humana si `dayDiff > 0`). |
| 7 | **Media** | `src/services/DuplicateInvoiceDetector.ts:83` | El fallback por `payee` en `checkDuplicateExpense()` no llama a `normalizePayee()`, por lo que `"Acme S.L."` vs `"Acme"` no se detecta como duplicado. | Reutilizar `normalizePayee()` existente (línea 110) en gastos igual que en ingresos. |
| 8 | **Baja** | `src/utils/mortgageCalc.ts:56-69` | En punto muerto exacto (`netBenefit === 0`), el mensaje imprime `"⛔ NO TE CONVIENE CAMBIAR ... PÉRDIDA NETA: 0€/año"`. | Añadir rama `netBenefit === 0` (`"⚖️ INDIFERENTE: ahorro y penalización se compensan (0€/año)"`). |
| 9 | **Baja** | `src/utils/mortgageCalc.ts:93` | `estimateMarketInsuranceCost(propertyValue)` no valida `Number.isFinite(propertyValue) && propertyValue >= 0`. | Añadir guarda análoga a `calculateSwitchViability()`. |
| 10 | **Info** | `src/services/DuplicateInvoiceDetector.ts:41` | `normalizeKey()` definida pero no utilizada (código muerto). | Eliminar o reutilizar con `strictNormalizeNif`. |

---

## 3. Cobertura de la suite sintética independiente (CPU local)

Ejecutar:

```powershell
node lab/data-foundry/kortia-parallel-eval.mjs
```

Cubre **21 escenarios sintéticos** en los 8 grupos funcionales solicitados:
- Validación de motores fiscales (`k-tax-01..03`).
- Autónomos y pluriactividad / casos límite (`k-auto-01..03`).
- Coherencia patrimonial y doble contabilización (`k-pat-01..02`).
- Simulaciones hipotecarias: sistema francés, tipo 0 %, punto muerto (`k-hip-01..03`).
- Conciliación bancaria: drift fecha valor y signo de abono (`k-bank-01..02`).
- Detección de duplicidades: multi-entidad, NIF con guiones, payee fuzzy (`k-dup-01..03`).
- Contradicciones económicas: base+IVA≠total y tipo IVA inválido (`k-con-01..03`).
- Datos insuficientes: abstención honesta (`k-ins-01..02`).
