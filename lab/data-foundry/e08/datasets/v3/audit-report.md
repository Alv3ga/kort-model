# E08 v3 — Auditoría Determinista de Calidad del Corpus

- **Estado:** PASS
- **Total ejemplos:** 1200 (train=760, dev=100, val=100, test_blind=120, test_final_independent=120)
- **Duplicados exactos:** 0
- **Esquemas/etiquetas inválidas:** 0
- **PII real detectada:** 0
- **Contaminación semántica cross-split (Jaccard >= 0.65):** 0 (máx observado: 0.4828)
- **Contaminación test_final_independent vs train/dev/val/test_blind:** 0 (máx: 0.1169)
- **Casi-duplicados en splits de evaluación (Jaccard >= 0.85):** 0
- **Fugas en export SFT train-only:** 0
- **Fugas del test final independiente en SFT:** 0
- **Balance test_final_independent (4 idiomas × 10 categorías):** PASS
- **Pruebas de reparación determinista de argumentos:** 120/120
- **Vocabulario único:** 2439 tokens
- **Rol test_blind:** regression_reference_only
- **Rol test_final_independent:** sealed_until_e08_p3
