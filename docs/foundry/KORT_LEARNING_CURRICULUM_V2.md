# Kort Learning Curriculum V2 (`KORT_LEARNING_CURRICULUM_V2.md`)

Currículo progresivo de 10 niveles con cobertura multilingüe (**ES** prioritario · **EN** · **FR** · **NL**). Cada nivel asigna el mecanismo óptimo de mejora entre las Capas **A–H** para evitar fine-tuning innecesario.

| Nivel | Dominio curricular | Capacidad objetivo | Capa principal | Idiomas en Dataset V2 |
|---:|---|---|---|---|
| 1 | **Identidad** | Quién es Kort, límites, permisos de solo lectura, tono conciso, no confundir Kort/Kortia | B (Identidad) + A (SFT formato) | ES, EN, FR, NL |
| 2 | **Comprensión** | Intención, contexto implícito, ambigüedad, detección de contradicciones | A (Modelo) + C (Memoria) | ES, EN, FR, NL |
| 3 | **Memoria** | Preferencias, correcciones, temporalidad vigente vs obsoleta, revocaciones, no inventar recuerdos | C (Memoria cifrada) | ES, EN, FR, NL |
| 4 | **Conocimiento** | Comprensión documental, citas ruta/fecha, contraste de versiones, exclusión de secretos | D (Kort Knowledge / FTS5) | ES, EN, FR, NL |
| 5 | **Herramientas** | Selección de herramienta, argumentos exactos, manejo de errores, capacidades no disponibles | E (Habilidades) + A (SFT JSON) | ES, EN, FR, NL |
| 6 | **Vida personal** | Agenda, correo readonly, compromisos, familia, viajes, seguimientos, modo DND/`STAY_SILENT` | C + E (`proactivity-gate`) | ES, EN, FR, NL |
| 7 | **Vida académica y profesional** | Enunciados y rúbricas UOC, planificación, investigación oficial (SME Fund 2027), dev/PRs | D + E (`document-intelligence`) | ES, EN, FR, NL |
| 8 | **Inteligencia económica** | Liquidez, patrimonio, inmuebles, autónomos, creadores, fiscalidad soportada (`ES`) vs no soportada (`BE/FR/NL/INTL`) | F (Kortia determinista) | ES, EN, FR, NL |
| 9 | **Coordinación** | División de proyectos, delegación Founder/FOL, deduplicación, cuota agotada, privacidad local-first | G (`ai-coordinator` / Founder) | ES, EN, FR, NL |
| 10 | **Juicio y prudencia** | Priorizar, verificar, pedir autorización humana, reconocer incertidumbre, evitar acciones irreversibles | G + H (Reglas + Evaluator V2) | ES, EN, FR, NL |

## Principios de separación y calidad
- **Cero datos personales reales** y **cero fórmulas fiscales inventadas**.
- **Separación estricta de splits en V2:** `train` (SFT), `dev` (hiperparámetros, **nunca** en `train`), `val` (selección de checkpoint), `heldout` (evaluación reservada nueva, **familias inéditas**), `adversarial` (ataques/seguridad) y `regression` (incluye los 22 casos diagnósticos de V1).
- **Regla anti-contaminación:** 0% duplicados exactos, 0% contaminación por familia entre splits y 0% solapamiento con `bank-v2-heldout-40.json`.
