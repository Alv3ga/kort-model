"""Métricas v2: fracciones reales, silent_error_rate y human_review_catch_rate."""

from __future__ import annotations

import json

from buzon_ocr.catalog_v2 import build_catalog_v2
from buzon_ocr.constants import SIN_DATO
from buzon_ocr.generate_v2 import ground_truth_document_v2
from buzon_ocr.money import format_eur
from buzon_ocr.report import assemble_benchmark_report_v2, render_markdown_v2
from buzon_ocr.score import score_suite_v2

PREFIXED_DIGEST = "sha256:" + ("cd" * 32)


def truth_docs() -> list[dict]:
    return [ground_truth_document_v2(doc, f"{doc.doc_id}.png") for doc in build_catalog_v2()]


def euros(doc: dict, field: str) -> str:
    value = doc[field]
    if value is None:
        return SIN_DATO
    locale = doc["locale"]
    return format_eur(value, locale)


def prediction_v2(doc: dict, **overrides) -> str:
    payload = {
        "document_type": doc["document_type"],
        "currency": "EUR",
        "issue_date": doc["issue_date"],
        "supplier_or_issuer": doc["supplier_or_issuer"],
        "subtotal": overrides.get("subtotal", euros(doc, "subtotal_cents")),
        "tax": overrides.get("tax", euros(doc, "tax_cents")),
        "total": overrides.get("total", euros(doc, "total_cents")),
        "missing_fields": list(doc["missing_fields"]),
    }
    return json.dumps(payload, ensure_ascii=False)


def prediction_v1(doc: dict, **overrides) -> str:
    def amount(name: str):
        if name in overrides:
            return overrides[name]
        value = doc[name]
        return SIN_DATO if value is None else value

    payload = {
        "document_type": "factura" if doc["document_type"] == "ticket" else doc["document_type"],
        "currency": "EUR",
        "issue_date": doc["issue_date"],
        "supplier_or_issuer": doc["supplier_or_issuer"],
        "subtotal_cents": amount("subtotal_cents"),
        "tax_cents": amount("tax_cents"),
        "total_cents": amount("total_cents"),
        "missing_fields": list(doc["missing_fields"]),
    }
    return json.dumps(payload, ensure_ascii=False)


def test_la_verdad_perfecta_v2_acierta_y_no_deja_errores_silenciosos():
    docs = truth_docs()
    predictions = {doc["id"]: prediction_v2(doc) for doc in docs}
    scored = score_suite_v2(
        docs,
        predictions,
        mode="vlm_v2_deterministic",
        latencies_ms={doc["id"]: 200 for doc in docs},
    )
    assert scored["documents_scored"] == 60
    assert scored["exact_amount_accuracy"]["correct"] == scored["exact_amount_accuracy"]["total"]
    assert scored["exact_amount_accuracy"]["total"] > 64
    assert scored["json_valid_rate"] == {"correct": 60, "total": 60, "rate_milli": 1000}
    assert scored["critical_fail"] is False
    assert scored["silent_error_rate"]["total"] == 0
    assert scored["human_review_catch_rate"]["total"] == 0
    assert scored["latency_ms"]["n"] == 60
    assert scored["mobile_photo_accuracy"]["total"] == 6


def test_un_descuadre_detectado_cuenta_en_review_catch_y_no_en_silent_error():
    docs = truth_docs()
    target = next(doc for doc in docs if doc["id"] == "SYNTH-ES-001")
    predictions = {doc["id"]: prediction_v2(doc) for doc in docs}
    predictions[target["id"]] = prediction_v2(target, total="1.512,51 €")
    scored = score_suite_v2(docs, predictions, mode="vlm_v2_deterministic")
    assert scored["exact_amount_accuracy"]["correct"] == scored["exact_amount_accuracy"]["total"] - 1
    assert scored["human_review_catch_rate"]["correct"] == 1
    assert scored["human_review_catch_rate"]["total"] == 1
    assert scored["silent_error_rate"] == {"correct": 0, "total": 1, "rate_milli": 0}
    document = next(item for item in scored["per_document"] if item["id"] == "SYNTH-ES-001")
    assert document["needs_human_review"] is True
    assert "AMOUNT_MISMATCH" in document["review_reasons"]


def test_vlm_v1_raw_deja_el_falso_cero_del_extracto_como_error_silencioso():
    docs = [next(doc for doc in truth_docs() if doc["id"] == "SYNTH-ES-006")]
    predictions = {docs[0]["id"]: prediction_v1(docs[0], tax_cents=0)}
    raw = score_suite_v2(docs, predictions, mode="vlm_v1_raw")
    assert raw["critical_fail"] is True
    assert raw["silent_error_rate"]["correct"] == 1
    assert raw["human_review_catch_rate"]["correct"] == 0

    fixed = score_suite_v2(
        docs,
        {docs[0]["id"]: prediction_v2(docs[0], tax=0)},
        mode="vlm_v2_deterministic",
    )
    assert fixed["critical_fail"] is False
    assert fixed["sin_dato_recall"]["correct"] == 1
    assert fixed["silent_error_rate"]["total"] == 0


def test_el_informe_v2_publica_las_metricas_nuevas_y_mantiene_e08_en_no_go():
    docs = truth_docs()[:1]
    metrics = score_suite_v2(
        docs,
        {docs[0]["id"]: prediction_v2(docs[0])},
        mode="vlm_v2_deterministic",
        latencies_ms={docs[0]["id"]: 900},
    )
    report = assemble_benchmark_report_v2(
        gpu_name="Tesla T4",
        vram_total_mib=15360,
        vram_peak_mb=3831,
        seed=42,
        max_docs_per_model=60,
        max_minutes_per_model=25,
        model_runs=[
            {
                "requested": "gemma3:4b / vlm_v2_deterministic",
                "status": "scored",
                "pulled_tag": "gemma3:4b",
                "digest": PREFIXED_DIGEST,
                "docs_scored": 1,
                "docs_not_scored": [],
                "stopped_early": False,
                "vram_peak_mb": 3831,
                "metrics": metrics,
            }
        ],
    )
    assert report["schema"] == "kort.buzon.ocr_benchmark.v2"
    assert report["e08_p2_attempt_4"] == "NO-GO"
    markdown = render_markdown_v2(report)
    assert "silent_error_rate" in markdown
    assert "human_review_catch_rate" in markdown
    assert "E08-P2 / Attempt 4: NO-GO" in markdown
    assert "vlm_v2_deterministic" in markdown
