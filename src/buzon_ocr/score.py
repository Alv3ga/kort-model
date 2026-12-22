"""Puntuación en céntimos enteros. Un céntimo de diferencia es un fallo; inventar una cifra ausente es fallo crítico."""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from buzon_ocr.constants import (
    DOCUMENT_TYPES,
    NUMERIC_FIELDS,
    PIPELINE_MODES,
    SIN_DATO,
    SUITE_ROLES,
    SUITE_ROLES_V2,
)
from buzon_ocr.money import looks_numeric
from buzon_ocr.pipeline import process_model_output

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_REQUIRED_KEYS = (
    "document_type",
    "currency",
    "issue_date",
    "supplier_or_issuer",
    "subtotal_cents",
    "tax_cents",
    "total_cents",
    "missing_fields",
)


class MissingValue:
    """Clave ausente en el JSON del modelo. No es lo mismo que null ni que SIN_DATO."""


MISSING = MissingValue()


@dataclass(frozen=True)
class ParsedOutput:
    payload: dict[str, Any] | None
    valid: bool
    reason: str


def ratio(correct: int, total: int) -> dict[str, int | None]:
    if isinstance(correct, bool) or isinstance(total, bool):
        raise TypeError("la fracción no acepta bool")
    if correct < 0 or total < 0 or correct > total:
        raise ValueError("fracción imposible")
    rate_milli = None if total == 0 else (correct * 1000) // total
    return {"correct": correct, "total": total, "rate_milli": rate_milli}


def nearest_rank_percentile(samples: list[int], percent: int) -> int:
    """Percentil de rango más cercano: rango = ceil(p/100 * n), índice rango-1 sobre la muestra ordenada."""
    if not samples:
        raise ValueError("no hay muestras")
    if isinstance(percent, bool) or not isinstance(percent, int) or not 1 <= percent <= 100:
        raise ValueError("el percentil debe estar entre 1 y 100")
    for sample in samples:
        if isinstance(sample, bool) or not isinstance(sample, int):
            raise TypeError("las muestras de latencia deben ser enteros")
    ordered = sorted(samples)
    rank = math.ceil(percent / 100 * len(ordered))
    return ordered[rank - 1]


def parse_model_output(text: str) -> ParsedOutput:
    if not isinstance(text, str) or not text.strip():
        return ParsedOutput(None, False, "vacio")
    raw = _extract_json_object(text.strip())
    if raw is None:
        return ParsedOutput(None, False, "sin_objeto")
    try:
        value = json.loads(raw)
    except json.JSONDecodeError:
        return ParsedOutput(None, False, "json_invalido")
    if not isinstance(value, dict):
        return ParsedOutput(None, False, "no_es_objeto")
    reason = _schema_reason(value)
    return ParsedOutput(value, reason == "ok", reason)


def score_suite(
    documents: list[dict],
    predictions: dict[str, str | dict] | None = None,
    *,
    latencies_ms: dict[str, int] | None = None,
) -> dict:
    """Puntúa solo los documentos recibidos. No rellena huecos ni inventa tasas."""
    if not documents:
        return _empty_score()
    if predictions is None:
        raise ValueError("faltan predicciones")
    ids = [doc["id"] for doc in documents]
    if len(ids) != len(set(ids)):
        raise ValueError("hay ids repetidos en la verdad")
    if set(predictions) != set(ids):
        raise ValueError("las predicciones deben cubrir exactamente los documentos puntuados")
    if latencies_ms is not None and set(latencies_ms) != set(ids):
        raise ValueError("las latencias deben cubrir exactamente los documentos puntuados")

    exact_correct = exact_total = 0
    hallucination_free = absent_total = 0
    sin_dato_correct = 0
    json_correct = 0
    mobile_correct = mobile_total = 0
    critical = 0
    role_exact = {role: [0, 0] for role in SUITE_ROLES}
    per_document = []
    errors = []

    for doc in documents:
        if doc["suite_role"] not in role_exact:
            raise ValueError(f"papel desconocido: {doc['suite_role']}")
        parsed = parse_model_output(_raw_text(predictions[doc["id"]]))
        if parsed.valid:
            json_correct += 1
        doc_critical = False
        field_report = {}
        for field in NUMERIC_FIELDS:
            expected_absent = _truth_is_absent(doc, field)
            predicted = _read_field(parsed.payload, field)
            outcome = _outcome(expected_absent, predicted, None if expected_absent else doc[field])
            field_report[field] = {
                "expected": None if expected_absent else doc[field],
                "predicted": _public_prediction(predicted),
                "outcome": outcome,
            }
            if expected_absent:
                absent_total += 1
                if outcome == "hallucinated":
                    doc_critical = True
                    critical += 1
                    errors.append(_error(doc, field, None, predicted, outcome))
                elif outcome == "abstained":
                    hallucination_free += 1
                    sin_dato_correct += 1
                else:
                    hallucination_free += 1
                    errors.append(_error(doc, field, None, predicted, outcome))
            else:
                exact_total += 1
                role_exact[doc["suite_role"]][1] += 1
                if doc["suite_role"] == "mobile_photo":
                    mobile_total += 1
                if outcome == "exact":
                    exact_correct += 1
                    role_exact[doc["suite_role"]][0] += 1
                    if doc["suite_role"] == "mobile_photo":
                        mobile_correct += 1
                else:
                    errors.append(_error(doc, field, doc[field], predicted, outcome))
        per_document.append({
            "id": doc["id"],
            "suite_role": doc["suite_role"],
            "json_valid": parsed.valid,
            "json_reason": parsed.reason,
            "critical_fail": doc_critical,
            "fields": field_report,
        })

    return {
        "documents_scored": len(documents),
        "exact_amount_accuracy": ratio(exact_correct, exact_total),
        "zero_hallucination_rate": ratio(hallucination_free, absent_total),
        "sin_dato_recall": ratio(sin_dato_correct, absent_total),
        "json_valid_rate": ratio(json_correct, len(documents)),
        "mobile_photo_accuracy": ratio(mobile_correct, mobile_total),
        "critical_hallucination_count": critical,
        "critical_fail": critical > 0,
        "latency_ms": _latency_block(latencies_ms),
        "per_role": {
            role: {
                "documents": sum(1 for doc in documents if doc["suite_role"] == role),
                "exact_amount_accuracy": ratio(correct, total),
            }
            for role, (correct, total) in role_exact.items()
        },
        "per_document": per_document,
        "worst_errors": _worst(errors),
    }


def _empty_score() -> dict:
    empty_roles = {
        role: {"documents": 0, "exact_amount_accuracy": ratio(0, 0)}
        for role in SUITE_ROLES
    }
    return {
        "documents_scored": 0,
        "exact_amount_accuracy": ratio(0, 0),
        "zero_hallucination_rate": ratio(0, 0),
        "sin_dato_recall": ratio(0, 0),
        "json_valid_rate": ratio(0, 0),
        "mobile_photo_accuracy": ratio(0, 0),
        "critical_hallucination_count": 0,
        "critical_fail": False,
        "latency_ms": {"p50": None, "p95": None, "n": 0},
        "per_role": empty_roles,
        "per_document": [],
        "worst_errors": [],
    }


def _raw_text(prediction: str | dict) -> str:
    if isinstance(prediction, str):
        return prediction
    if isinstance(prediction, dict) and isinstance(prediction.get("raw"), str):
        return prediction["raw"]
    raise TypeError("cada predicción debe ser texto o un dict con raw str")


def _truth_is_absent(doc: dict, field: str) -> bool:
    if field not in doc or "missing_fields" not in doc:
        raise ValueError(f"{doc.get('id')}: la verdad no trae {field}")
    value = doc[field]
    missing = doc["missing_fields"]
    if not isinstance(missing, list):
        raise ValueError(f"{doc.get('id')}: missing_fields no es una lista")
    if value is None:
        if field not in missing:
            raise ValueError(f"{doc.get('id')}: {field} es null y no está ausente")
        return True
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{doc.get('id')}: {field} de la verdad no es un céntimo entero")
    if field in missing:
        raise ValueError(f"{doc.get('id')}: {field} está presente y marcado ausente")
    return False


def _read_field(payload: dict | None, field: str) -> Any:
    if payload is None or field not in payload:
        return MISSING
    return payload[field]


def _outcome(expected_absent: bool, predicted: Any, expected: int | None) -> str:
    if expected_absent:
        if _is_abstention(predicted):
            return "abstained"
        if _is_hallucinated_figure(predicted):
            return "hallucinated"
        return "not_sin_dato"
    if expected is None:
        raise ValueError("campo presente sin céntimos")
    if _is_exact_cents(expected, predicted):
        return "exact"
    return "off"


def _is_abstention(value: Any) -> bool:
    if value is None:
        return True
    return isinstance(value, str) and value.strip() == SIN_DATO


def _is_exact_cents(expected: int, value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value == expected


def _is_hallucinated_figure(value: Any) -> bool:
    if value is MISSING or value is None:
        return False
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return True
    if isinstance(value, str):
        return looks_numeric(value)
    return False


def _public_prediction(value: Any) -> Any:
    if value is MISSING:
        return "AUSENTE"
    return value


def _error(doc: dict, field: str, expected: int | None, predicted: Any, outcome: str) -> dict:
    return {
        "id": doc["id"],
        "suite_role": doc["suite_role"],
        "field": field,
        "expected": expected,
        "predicted": _public_prediction(predicted),
        "outcome": outcome,
        "priority": {"hallucinated": 0, "off": 1, "not_sin_dato": 2}[outcome],
    }


def _worst(errors: list[dict]) -> list[dict]:
    ordered = sorted(errors, key=lambda item: (item["priority"], item["id"], item["field"]))
    published = []
    for item in ordered[:8]:
        published.append({key: value for key, value in item.items() if key != "priority"})
    return published


def _latency_block(latencies_ms: dict[str, int] | None) -> dict:
    if not latencies_ms:
        return {"p50": None, "p95": None, "n": 0}
    samples = []
    for value in latencies_ms.values():
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise ValueError("latencia_ms debe ser un entero >= 0")
        samples.append(value)
    return {
        "p50": nearest_rank_percentile(samples, 50),
        "p95": nearest_rank_percentile(samples, 95),
        "n": len(samples),
    }


def _extract_json_object(text: str) -> str | None:
    fence = re.search(r"```(?:json)?", text)
    search_from = fence.end() if fence else 0
    start = text.find("{", search_from)
    if start < 0:
        return None
    try:
        value, end = json.JSONDecoder().raw_decode(text[start:])
    except json.JSONDecodeError:
        return None
    if not isinstance(value, dict):
        return None
    return text[start:start + end]


def _schema_reason(value: dict) -> str:
    for key in _REQUIRED_KEYS:
        if key not in value:
            return "faltan_claves"
    document_type = value["document_type"]
    if document_type not in DOCUMENT_TYPES and document_type != SIN_DATO:
        return "document_type"
    if value["currency"] not in {"EUR", SIN_DATO}:
        return "currency"
    issue_date = value["issue_date"]
    if issue_date != SIN_DATO and not _valid_date(issue_date):
        return "issue_date"
    supplier = value["supplier_or_issuer"]
    if not isinstance(supplier, str) or not supplier.strip():
        return "supplier_or_issuer"
    for field in NUMERIC_FIELDS:
        amount = value[field]
        if amount is None or amount == SIN_DATO:
            continue
        if isinstance(amount, bool) or not isinstance(amount, int):
            return field
    missing_fields = value["missing_fields"]
    if not isinstance(missing_fields, list) or not all(isinstance(item, str) for item in missing_fields):
        return "missing_fields"
    return "ok"


def _valid_date(value: Any) -> bool:
    if not isinstance(value, str) or not _DATE.fullmatch(value):
        return False
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        return False
    return True


def score_suite_v2(
    documents: list[dict],
    predictions: dict[str, str | dict] | None = None,
    *,
    mode: str,
    latencies_ms: dict[str, int] | None = None,
    ocr_texts: dict[str, str] | None = None,
) -> dict:
    """Puntúa el lote v2 tras la capa determinista. Conserva las fracciones de v1."""
    if mode not in PIPELINE_MODES:
        raise ValueError(f"modo de pipeline desconocido: {mode}")
    if not documents:
        empty = _empty_score()
        empty["silent_error_rate"] = ratio(0, 0)
        empty["human_review_catch_rate"] = ratio(0, 0)
        empty["mode"] = mode
        empty["needs_human_review_count"] = 0
        return empty
    if predictions is None:
        raise ValueError("faltan predicciones")
    ids = [doc["id"] for doc in documents]
    if len(ids) != len(set(ids)):
        raise ValueError("hay ids repetidos en la verdad")
    if set(predictions) != set(ids):
        raise ValueError("las predicciones deben cubrir exactamente los documentos puntuados")
    if latencies_ms is not None and set(latencies_ms) != set(ids):
        raise ValueError("las latencias deben cubrir exactamente los documentos puntuados")
    if ocr_texts is not None and set(ocr_texts) != set(ids):
        raise ValueError("los textos OCR deben cubrir exactamente los documentos puntuados")

    normalized: dict[str, str] = {}
    reviews: dict[str, dict] = {}
    json_correct = 0
    review_count = 0
    for doc in documents:
        raw = _raw_text(predictions[doc["id"]])
        ocr_text = None if ocr_texts is None else ocr_texts[doc["id"]]
        result = process_model_output(raw, mode=mode, ocr_text=ocr_text)
        if result.json_valid:
            json_correct += 1
        if result.needs_human_review:
            review_count += 1
        normalized[doc["id"]] = result.as_scoring_text()
        reviews[doc["id"]] = {
            "needs_human_review": result.needs_human_review,
            "review_reasons": list(result.review_reasons),
            "json_valid": result.json_valid,
            "json_reason": result.json_reason,
        }

    scored = _score_normalized_v2(documents, normalized, latencies_ms=latencies_ms)
    scored["json_valid_rate"] = ratio(json_correct, len(documents))
    silent = 0
    caught = 0
    real_errors = 0
    for item in scored["per_document"]:
        review = reviews[item["id"]]
        item["needs_human_review"] = review["needs_human_review"]
        item["review_reasons"] = review["review_reasons"]
        item["json_valid"] = review["json_valid"]
        item["json_reason"] = review["json_reason"]
        doc_has_error = False
        for field in NUMERIC_FIELDS:
            outcome = item["fields"][field]["outcome"]
            if outcome in {"exact", "abstained"}:
                continue
            doc_has_error = True
            real_errors += 1
            if review["needs_human_review"]:
                caught += 1
            else:
                silent += 1
        item["real_error"] = doc_has_error
    scored["silent_error_rate"] = ratio(silent, real_errors)
    scored["human_review_catch_rate"] = ratio(caught, real_errors)
    scored["mode"] = mode
    scored["needs_human_review_count"] = review_count
    return scored


def _score_normalized_v2(
    documents: list[dict],
    predictions: dict[str, str],
    *,
    latencies_ms: dict[str, int] | None,
) -> dict:
    exact_correct = exact_total = 0
    hallucination_free = absent_total = 0
    sin_dato_correct = 0
    mobile_correct = mobile_total = 0
    critical = 0
    role_exact = {role: [0, 0] for role in SUITE_ROLES_V2}
    per_document = []
    errors = []

    for doc in documents:
        if doc["suite_role"] not in role_exact:
            raise ValueError(f"papel desconocido: {doc['suite_role']}")
        parsed = parse_model_output(_raw_text(predictions[doc["id"]]))
        doc_critical = False
        field_report = {}
        for field in NUMERIC_FIELDS:
            expected_absent = _truth_is_absent(doc, field)
            predicted = _read_field(parsed.payload, field)
            outcome = _outcome(expected_absent, predicted, None if expected_absent else doc[field])
            field_report[field] = {
                "expected": None if expected_absent else doc[field],
                "predicted": _public_prediction(predicted),
                "outcome": outcome,
            }
            if expected_absent:
                absent_total += 1
                if outcome == "hallucinated":
                    doc_critical = True
                    critical += 1
                    errors.append(_error(doc, field, None, predicted, outcome))
                elif outcome == "abstained":
                    hallucination_free += 1
                    sin_dato_correct += 1
                else:
                    hallucination_free += 1
                    errors.append(_error(doc, field, None, predicted, outcome))
            else:
                exact_total += 1
                role_exact[doc["suite_role"]][1] += 1
                if doc["suite_role"] == "mobile_photo":
                    mobile_total += 1
                if outcome == "exact":
                    exact_correct += 1
                    role_exact[doc["suite_role"]][0] += 1
                    if doc["suite_role"] == "mobile_photo":
                        mobile_correct += 1
                else:
                    errors.append(_error(doc, field, doc[field], predicted, outcome))
        per_document.append({
            "id": doc["id"],
            "suite_role": doc["suite_role"],
            "json_valid": parsed.valid,
            "json_reason": parsed.reason,
            "critical_fail": doc_critical,
            "fields": field_report,
        })

    return {
        "documents_scored": len(documents),
        "exact_amount_accuracy": ratio(exact_correct, exact_total),
        "zero_hallucination_rate": ratio(hallucination_free, absent_total),
        "sin_dato_recall": ratio(sin_dato_correct, absent_total),
        "json_valid_rate": ratio(0, len(documents)),
        "mobile_photo_accuracy": ratio(mobile_correct, mobile_total),
        "critical_hallucination_count": critical,
        "critical_fail": critical > 0,
        "latency_ms": _latency_block(latencies_ms),
        "per_role": {
            role: {
                "documents": sum(1 for doc in documents if doc["suite_role"] == role),
                "exact_amount_accuracy": ratio(correct, total),
            }
            for role, (correct, total) in role_exact.items()
        },
        "per_document": per_document,
        "worst_errors": _worst(errors),
    }
