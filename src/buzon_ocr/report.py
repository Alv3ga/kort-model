"""Informe del benchmark. Las tasas solo salen de fracciones ya medidas."""

from __future__ import annotations

from buzon_ocr.constants import E08_P2_ATTEMPT_4, SCHEMA_REPORT, SCHEMA_REPORT_V2
from buzon_ocr.models import normalize_digest

_METRIC_KEYS = (
    "exact_amount_accuracy",
    "zero_hallucination_rate",
    "sin_dato_recall",
    "json_valid_rate",
    "mobile_photo_accuracy",
)
_SKIPPED = {"skipped_registry", "skipped_time_cap", "skipped_cpu"}


def assemble_benchmark_report(
    *,
    gpu_name: str,
    vram_total_mib: int,
    vram_peak_mb: int | None,
    model_runs: list[dict],
    seed: int,
    max_docs_per_model: int,
    max_minutes_per_model: int,
) -> dict:
    if not isinstance(gpu_name, str) or not gpu_name.strip():
        raise ValueError("falta el nombre de GPU medido con nvidia-smi")
    if isinstance(vram_total_mib, bool) or not isinstance(vram_total_mib, int) or vram_total_mib < 1:
        raise ValueError("vram_total_mib debe ser el entero de nvidia-smi")
    _check_peak(vram_peak_mb)
    if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0:
        raise ValueError("semilla inválida")
    if max_docs_per_model < 1 or max_minutes_per_model < 1:
        raise ValueError("los topes deben ser positivos")
    checked = [_check_run(run) for run in model_runs]
    return {
        "schema": SCHEMA_REPORT,
        "synthetic_only": True,
        "paid_api_invoked": False,
        "training_performed": False,
        "e08_p2_attempt_4": E08_P2_ATTEMPT_4,
        "seed": seed,
        "gpu": {
            "name": gpu_name.strip(),
            "vram_total_mib": vram_total_mib,
            "vram_peak_mb": vram_peak_mb,
            "vram_unit": "MiB",
            "vram_source": "nvidia-smi",
        },
        "limits": {
            "max_docs_per_model": max_docs_per_model,
            "max_minutes_per_model": max_minutes_per_model,
        },
        "models": checked,
    }


def render_markdown(report: dict) -> str:
    gpu = report["gpu"]
    lines = [
        "# Buzón de Kort · benchmark OCR sintético",
        "",
        f"- synthetic_only: {str(report['synthetic_only']).lower()}",
        f"- paid_api_invoked: {str(report['paid_api_invoked']).lower()}",
        f"- training_performed: {str(report['training_performed']).lower()}",
        f"- E08-P2 / Attempt 4: {report['e08_p2_attempt_4']}",
        f"- semilla de los PNG: {report['seed']}",
        f"- GPU: {gpu['name']}",
        f"- VRAM total (MiB, nvidia-smi): {gpu['vram_total_mib']}",
        f"- vram_peak_mb: {_peak_text(gpu['vram_peak_mb'])}",
        "",
        "Las fracciones son el numerador y el denominador de esta ejecución. "
        "El porcentaje entre paréntesis está truncado a un decimal y no sustituye a la fracción. "
        "Un modelo omitido no tiene tasa.",
        "",
        f"Tope: {report['limits']['max_docs_per_model']} documentos y "
        f"{report['limits']['max_minutes_per_model']} minutos por modelo.",
        "",
        "| Modelo pedido | Estado | Etiqueta | Digest | exact_amount | zero_hallucination | sin_dato_recall | json_valid | mobile_photo | latencia p50/p95 ms | vram_peak_mb |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for run in report["models"]:
        lines.append(_table_row(run))
    lines.append("")
    for run in report["models"]:
        lines.extend(_model_detail(run))
    return "\n".join(lines).rstrip() + "\n"


def format_ratio(block: dict) -> str:
    total = block["total"]
    if total == 0 or block["rate_milli"] is None:
        return "n/a (0/0)"
    whole, frac = divmod(int(block["rate_milli"]), 10)
    return f"{block['correct']}/{total} ({whole},{frac} % truncado)"


def _check_peak(value: int | None) -> None:
    if value is None:
        return
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError("vram_peak_mb debe ser un entero medido o null")


def _check_run(run: dict) -> dict:
    status = run.get("status")
    requested = run.get("requested")
    if not isinstance(requested, str) or not requested:
        raise ValueError("falta el modelo pedido")
    if status == "scored":
        metrics = run.get("metrics")
        if not isinstance(metrics, dict):
            raise ValueError(f"{requested}: una pasada puntuada no trae métricas")
        _require_metrics(metrics)
        if run.get("docs_scored") != metrics["documents_scored"] or metrics["documents_scored"] < 1:
            raise ValueError(f"{requested}: docs_scored no cuadra con las métricas")
        if not isinstance(run.get("pulled_tag"), str) or not run["pulled_tag"]:
            raise ValueError(f"{requested}: falta la etiqueta descargada")
        digest = run.get("digest")
        if not isinstance(digest, str) or normalize_digest(digest) != digest:
            raise ValueError(f"{requested}: falta el digest sha256:<64 hex>")
    elif status in _SKIPPED:
        if run.get("metrics") is not None or run.get("docs_scored") not in (0, None):
            raise ValueError(f"{requested}: un modelo omitido no puede llevar métricas")
    else:
        raise ValueError(f"estado de modelo desconocido: {status}")
    not_scored = run.get("docs_not_scored") or []
    if not isinstance(not_scored, list) or not all(isinstance(item, str) for item in not_scored):
        raise ValueError(f"{requested}: docs_not_scored inválido")
    stopped = bool(run.get("stopped_early"))
    if stopped != bool(not_scored):
        raise ValueError(f"{requested}: stopped_early no cuadra con los documentos no puntuados")
    _check_peak(run.get("vram_peak_mb"))
    return run


def _require_metrics(metrics: dict) -> None:
    for key in _METRIC_KEYS:
        block = metrics[key]
        expected = None if block["total"] == 0 else (block["correct"] * 1000) // block["total"]
        if block["rate_milli"] != expected:
            raise ValueError(f"{key}: rate_milli no es la fracción truncada")
    latency = metrics["latency_ms"]
    if latency["n"] == 0:
        if latency["p50"] is not None or latency["p95"] is not None:
            raise ValueError("hay percentiles sin muestras de latencia")
        return
    if not isinstance(latency["p50"], int) or not isinstance(latency["p95"], int):
        raise ValueError("los percentiles de latencia no son enteros medidos")
    if latency["n"] < 1:
        raise ValueError("el recuento de latencia no cuadra")


def _peak_text(value: int | None) -> str:
    if value is None:
        return "no medido"
    return f"{value} MiB (nvidia-smi memory.used)"


def _table_row(run: dict) -> str:
    if run["status"] != "scored":
        return (
            f"| {run['requested']} | omitido ({run['status']}) | — | — | — | — | — | — | — | — | — |"
        )
    metrics = run["metrics"]
    latency = metrics["latency_ms"]
    latency_text = "n/a" if latency["n"] == 0 else f"{latency['p50']}/{latency['p95']} (n={latency['n']})"
    peak = "no medido" if run.get("vram_peak_mb") is None else str(run["vram_peak_mb"])
    return (
        f"| {run['requested']} | puntuado | {run['pulled_tag']} | `{run['digest']}` | "
        f"{format_ratio(metrics['exact_amount_accuracy'])} | "
        f"{format_ratio(metrics['zero_hallucination_rate'])} | "
        f"{format_ratio(metrics['sin_dato_recall'])} | "
        f"{format_ratio(metrics['json_valid_rate'])} | "
        f"{format_ratio(metrics['mobile_photo_accuracy'])} | "
        f"{latency_text} | {peak} |"
    )


def _model_detail(run: dict) -> list[str]:
    lines = [f"## {run['requested']}", ""]
    if run["status"] != "scored":
        detail = run.get("detail") or "sin métricas de inferencia"
        lines.extend([
            f"Estado: omitido ({run['status']}). {detail}",
            "",
        ])
        return lines
    lines.extend([
        f"- etiqueta exacta: `{run['pulled_tag']}`",
        f"- digest: `{run['digest']}`",
        f"- documentos puntuados: {run['docs_scored']}",
        f"- vram_peak_mb: {_peak_text(run.get('vram_peak_mb'))}",
    ])
    if run.get("docs_not_scored"):
        lines.append("- no puntuados por el tope: " + ", ".join(run["docs_not_scored"]))
    metrics = run["metrics"]
    if metrics["critical_fail"]:
        lines.append(
            f"- fallo crítico: {metrics['critical_hallucination_count']} "
            "cifras inventadas en campos ausentes"
        )
    lines.extend(["", "### Por tipo", ""])
    for role, block in metrics["per_role"].items():
        lines.append(
            f"- {role}: {block['documents']} documentos, "
            f"exact_amount {format_ratio(block['exact_amount_accuracy'])}"
        )
    lines.extend(["", "### Peores errores", ""])
    if not metrics["worst_errors"]:
        lines.append("Ningún error en los campos puntuados.")
    else:
        for error in metrics["worst_errors"]:
            lines.append(
                f"- `{error['id']}` {error['field']}: esperado `{error['expected']}`, "
                f"obtuvo `{error['predicted']}` ({error['outcome']})"
            )
    lines.append("")
    return lines


_METRIC_KEYS_V2 = _METRIC_KEYS + (
    "silent_error_rate",
    "human_review_catch_rate",
)


def assemble_benchmark_report_v2(
    *,
    gpu_name: str,
    vram_total_mib: int,
    vram_peak_mb: int | None,
    model_runs: list[dict],
    seed: int,
    max_docs_per_model: int,
    max_minutes_per_model: int,
) -> dict:
    report = assemble_benchmark_report(
        gpu_name=gpu_name,
        vram_total_mib=vram_total_mib,
        vram_peak_mb=vram_peak_mb,
        model_runs=[_normalize_v2_run(run) for run in model_runs],
        seed=seed,
        max_docs_per_model=max_docs_per_model,
        max_minutes_per_model=max_minutes_per_model,
    )
    report["schema"] = SCHEMA_REPORT_V2
    report["pipeline_modes"] = [
        "vlm_v1_raw",
        "vlm_v2_deterministic",
        "ocr_plus_vlm_v2",
    ]
    return report


def render_markdown_v2(report: dict) -> str:
    gpu = report["gpu"]
    lines = [
        "# Buzón de Kort · benchmark OCR sintético v2",
        "",
        f"- synthetic_only: {str(report['synthetic_only']).lower()}",
        f"- paid_api_invoked: {str(report['paid_api_invoked']).lower()}",
        f"- training_performed: {str(report['training_performed']).lower()}",
        f"- E08-P2 / Attempt 4: {report['e08_p2_attempt_4']}",
        f"- semilla de los PNG: {report['seed']}",
        f"- GPU: {gpu['name']}",
        f"- VRAM total (MiB, nvidia-smi): {gpu['vram_total_mib']}",
        f"- vram_peak_mb: {_peak_text(gpu['vram_peak_mb'])}",
        "",
        "Comparativa A/B: `vlm_v1_raw` (línea base), `vlm_v2_deterministic` "
        "(prompt en euros + parser/validador) y `ocr_plus_vlm_v2` "
        "(Tesseract + cruce de importes). Las fracciones son el numerador y el "
        "denominador de esta ejecución.",
        "",
        f"Tope: {report['limits']['max_docs_per_model']} documentos y "
        f"{report['limits']['max_minutes_per_model']} minutos por pasada.",
        "",
        "| Pasada | Estado | exact_amount | zero_hallucination | sin_dato_recall | json_valid | mobile_photo | silent_error | review_catch | latencia p50/p95 ms | vram_peak_mb |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for run in report["models"]:
        lines.append(_table_row_v2(run))
    lines.append("")
    for run in report["models"]:
        lines.extend(_model_detail_v2(run))
    return "\n".join(lines).rstrip() + "\n"


def _normalize_v2_run(run: dict) -> dict:
    status = run.get("status")
    if status == "scored":
        metrics = run.get("metrics")
        if not isinstance(metrics, dict):
            raise ValueError(f"{run.get('requested')}: una pasada puntuada no trae métricas")
        for key in _METRIC_KEYS_V2:
            block = metrics[key]
            expected = None if block["total"] == 0 else (block["correct"] * 1000) // block["total"]
            if block["rate_milli"] != expected:
                raise ValueError(f"{key}: rate_milli no es la fracción truncada")
    return run


def _table_row_v2(run: dict) -> str:
    if run["status"] != "scored":
        return (
            f"| {run['requested']} | omitido ({run['status']}) | — | — | — | — | — | — | — | — | — |"
        )
    metrics = run["metrics"]
    latency = metrics["latency_ms"]
    latency_text = "n/a" if latency["n"] == 0 else f"{latency['p50']}/{latency['p95']} (n={latency['n']})"
    peak = "no medido" if run.get("vram_peak_mb") is None else str(run["vram_peak_mb"])
    return (
        f"| {run['requested']} | puntuado | "
        f"{format_ratio(metrics['exact_amount_accuracy'])} | "
        f"{format_ratio(metrics['zero_hallucination_rate'])} | "
        f"{format_ratio(metrics['sin_dato_recall'])} | "
        f"{format_ratio(metrics['json_valid_rate'])} | "
        f"{format_ratio(metrics['mobile_photo_accuracy'])} | "
        f"{format_ratio(metrics['silent_error_rate'])} | "
        f"{format_ratio(metrics['human_review_catch_rate'])} | "
        f"{latency_text} | {peak} |"
    )


def _model_detail_v2(run: dict) -> list[str]:
    lines = [f"## {run['requested']}", ""]
    if run["status"] != "scored":
        detail = run.get("detail") or "sin métricas de inferencia"
        lines.extend([
            f"Estado: omitido ({run['status']}). {detail}",
            "",
        ])
        return lines
    metrics = run["metrics"]
    lines.extend([
        f"- etiqueta exacta: `{run['pulled_tag']}`",
        f"- digest: `{run['digest']}`",
        f"- documentos puntuados: {run['docs_scored']}",
        f"- vram_peak_mb: {_peak_text(run.get('vram_peak_mb'))}",
        f"- silent_error_rate: {format_ratio(metrics['silent_error_rate'])}",
        f"- human_review_catch_rate: {format_ratio(metrics['human_review_catch_rate'])}",
        f"- needs_human_review_count: {metrics.get('needs_human_review_count', 0)}",
    ])
    if metrics["critical_fail"]:
        lines.append(
            f"- fallo crítico: {metrics['critical_hallucination_count']} "
            "cifras inventadas en campos ausentes"
        )
    lines.extend(["", "### Peores errores", ""])
    if not metrics["worst_errors"]:
        lines.append("Ningún error en los campos puntuados.")
    else:
        for error in metrics["worst_errors"]:
            lines.append(
                f"- `{error['id']}` {error['field']}: esperado `{error['expected']}`, "
                f"obtuvo `{error['predicted']}` ({error['outcome']})"
            )
    lines.append("")
    return lines

