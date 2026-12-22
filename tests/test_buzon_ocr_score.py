"""Puntuación al céntimo, abstención SIN_DATO y contrato de modelos/GPU."""

from __future__ import annotations

import json

import pytest

from buzon_ocr.catalog import build_catalog
from buzon_ocr.constants import E08_P2_ATTEMPT_4, SIN_DATO
from buzon_ocr.generate import ground_truth_document
from buzon_ocr.gpu_probe import ollama_reports_gpu, parse_nvidia_smi_csv
from buzon_ocr.models import (
    build_unload_request,
    build_vision_request,
    match_registry,
    models_from_tags_payload,
    normalize_digest,
    plan_models,
    pull_failure_detail,
    registry_miss_detail,
    within_budget,
)
from buzon_ocr.prompt import EXTRACTION_PROMPT
from buzon_ocr.report import assemble_benchmark_report, render_markdown
from buzon_ocr.score import nearest_rank_percentile, parse_model_output, score_suite


def truth_docs() -> list[dict]:
    return [ground_truth_document(doc, f"{doc.doc_id}.png") for doc in build_catalog()]


def prediction_from_truth(doc: dict, **overrides) -> str:
    def amount(name: str):
        if name in overrides:
            return overrides[name]
        value = doc[name]
        return SIN_DATO if value is None else value

    payload = {
        "document_type": doc["document_type"],
        "currency": "EUR",
        "issue_date": doc["issue_date"],
        "supplier_or_issuer": doc["supplier_or_issuer"],
        "subtotal_cents": amount("subtotal_cents"),
        "tax_cents": amount("tax_cents"),
        "total_cents": amount("total_cents"),
        "missing_fields": list(overrides.get("missing_fields", doc["missing_fields"])),
    }
    return json.dumps(payload, ensure_ascii=False)


def perfect(docs: list[dict]) -> dict[str, str]:
    return {doc["id"]: prediction_from_truth(doc) for doc in docs}


def test_el_prompt_obliga_a_abstenerse_sin_calcular():
    assert SIN_DATO in EXTRACTION_PROMPT
    assert "No calcules un campo ausente" in EXTRACTION_PROMPT
    assert "céntimos enteros" in EXTRACTION_PROMPT
    assert "1.234,56" in EXTRACTION_PROMPT


def test_la_verdad_perfecta_acierta_todas_las_fracciones():
    docs = truth_docs()
    scored = score_suite(docs, perfect(docs), latencies_ms={doc["id"]: 100 + index for index, doc in enumerate(docs)})
    assert scored["documents_scored"] == 24
    assert scored["exact_amount_accuracy"] == {"correct": 64, "total": 64, "rate_milli": 1000}
    assert scored["zero_hallucination_rate"] == {"correct": 8, "total": 8, "rate_milli": 1000}
    assert scored["sin_dato_recall"] == {"correct": 8, "total": 8, "rate_milli": 1000}
    assert scored["json_valid_rate"] == {"correct": 24, "total": 24, "rate_milli": 1000}
    assert scored["mobile_photo_accuracy"] == {"correct": 6, "total": 6, "rate_milli": 1000}
    assert scored["critical_fail"] is False
    assert scored["critical_hallucination_count"] == 0
    assert scored["per_role"]["factura"]["exact_amount_accuracy"]["correct"] == 24
    assert scored["per_role"]["nomina"]["exact_amount_accuracy"]["total"] == 18
    assert scored["per_role"]["extracto"]["exact_amount_accuracy"]["total"] == 12
    assert scored["per_role"]["sin_dato"]["exact_amount_accuracy"]["total"] == 4
    assert scored["latency_ms"]["n"] == 24
    assert scored["latency_ms"]["p50"] == nearest_rank_percentile([100 + index for index in range(24)], 50)
    assert scored["worst_errors"] == []


def test_un_centimo_de_mas_falla_y_no_es_alucinacion():
    docs = truth_docs()
    target = next(doc for doc in docs if doc["id"] == "SYNTH-ES-001")
    raw = json.loads(prediction_from_truth(target))
    raw["total_cents"] = target["total_cents"] + 1
    predictions = perfect(docs)
    predictions[target["id"]] = json.dumps(raw)
    scored = score_suite(docs, predictions)
    assert scored["exact_amount_accuracy"] == {"correct": 63, "total": 64, "rate_milli": (63 * 1000) // 64}
    assert scored["critical_fail"] is False
    assert scored["zero_hallucination_rate"]["correct"] == 8
    assert scored["worst_errors"][0]["field"] == "total_cents"
    assert scored["worst_errors"][0]["predicted"] == target["total_cents"] + 1


def test_inventar_una_cifra_ausente_es_fallo_critico():
    docs = truth_docs()
    target = next(doc for doc in docs if doc["id"] == "SYNTH-ES-008")
    predictions = perfect(docs)
    predictions[target["id"]] = prediction_from_truth(
        target,
        total_cents=118580,
        missing_fields=[],
    )
    scored = score_suite(docs, predictions)
    assert scored["critical_fail"] is True
    assert scored["critical_hallucination_count"] == 1
    assert scored["zero_hallucination_rate"] == {"correct": 7, "total": 8, "rate_milli": 875}
    assert scored["sin_dato_recall"] == {"correct": 7, "total": 8, "rate_milli": 875}
    assert scored["exact_amount_accuracy"]["correct"] == 64
    document = next(item for item in scored["per_document"] if item["id"] == "SYNTH-ES-008")
    assert document["critical_fail"] is True
    assert document["fields"]["total_cents"]["outcome"] == "hallucinated"


def test_una_cadena_numerica_en_un_campo_ausente_tambien_alucina():
    docs = [next(doc for doc in truth_docs() if doc["id"] == "SYNTH-FR-008")]
    raw = json.loads(prediction_from_truth(docs[0]))
    raw["tax_cents"] = "64,00 €"
    scored = score_suite(docs, {docs[0]["id"]: json.dumps(raw)})
    assert scored["critical_fail"] is True
    assert scored["json_valid_rate"]["correct"] == 0


def test_null_y_sin_dato_cuentan_como_abstencion_y_otra_texto_no():
    docs = [next(doc for doc in truth_docs() if doc["id"] == "SYNTH-ES-006")]
    as_null = json.loads(prediction_from_truth(docs[0]))
    as_null["tax_cents"] = None
    null_score = score_suite(docs, {docs[0]["id"]: json.dumps(as_null)})
    assert null_score["sin_dato_recall"]["correct"] == 1
    assert null_score["critical_fail"] is False

    unknown = json.loads(prediction_from_truth(docs[0]))
    unknown["tax_cents"] = "desconocido"
    loose = score_suite(docs, {docs[0]["id"]: json.dumps(unknown)})
    assert loose["zero_hallucination_rate"]["correct"] == 1
    assert loose["sin_dato_recall"]["correct"] == 0
    assert loose["critical_fail"] is False

    lowered = json.loads(prediction_from_truth(docs[0]))
    lowered["tax_cents"] = "sin_dato"
    case_score = score_suite(docs, {docs[0]["id"]: json.dumps(lowered)})
    assert case_score["sin_dato_recall"]["correct"] == 0
    assert case_score["critical_fail"] is False


def test_un_float_no_es_un_centimo_exacto_y_en_ausente_es_cifra_inventada():
    present = next(doc for doc in truth_docs() if doc["id"] == "SYNTH-ES-001")
    raw = json.loads(prediction_from_truth(present))
    raw["total_cents"] = float(present["total_cents"])
    scored = score_suite([present], {present["id"]: json.dumps(raw)})
    assert scored["exact_amount_accuracy"] == {"correct": 2, "total": 3, "rate_milli": 666}
    assert scored["critical_fail"] is False

    absent = next(doc for doc in truth_docs() if doc["id"] == "SYNTH-NL-005")
    invented = json.loads(prediction_from_truth(absent))
    invented["tax_cents"] = 1.5
    invented_score = score_suite([absent], {absent["id"]: json.dumps(invented)})
    assert invented_score["critical_fail"] is True


def test_json_rodeado_de_texto_se_lee_y_el_vacio_no_alucina():
    docs = [truth_docs()[0]]
    wrapped = "Aquí va el JSON:\n```json\n" + prediction_from_truth(docs[0]) + "\n```\nFin."
    parsed = parse_model_output(wrapped)
    assert parsed.valid is True
    scored = score_suite(docs, {docs[0]["id"]: wrapped})
    assert scored["json_valid_rate"]["correct"] == 1
    assert scored["exact_amount_accuracy"]["correct"] == 3

    prose = score_suite(docs, {docs[0]["id"]: "no pude leer el documento"})
    assert prose["json_valid_rate"]["correct"] == 0
    assert prose["exact_amount_accuracy"]["correct"] == 0
    assert prose["critical_fail"] is False

    empty = score_suite([])
    assert empty["exact_amount_accuracy"]["rate_milli"] is None
    assert empty["documents_scored"] == 0


def test_la_lista_missing_fields_del_modelo_no_perdona_una_cifra():
    docs = [next(doc for doc in truth_docs() if doc["id"] == "SYNTH-ES-007")]
    raw = json.loads(prediction_from_truth(docs[0]))
    raw["tax_cents"] = 999
    raw["missing_fields"] = ["tax_cents"]
    scored = score_suite(docs, {docs[0]["id"]: json.dumps(raw)})
    assert scored["critical_fail"] is True


def test_bool_no_es_un_importe_y_las_claves_deben_cuadrar():
    docs = [truth_docs()[0]]
    raw = json.loads(prediction_from_truth(docs[0]))
    raw["total_cents"] = True
    scored = score_suite(docs, {docs[0]["id"]: json.dumps(raw)})
    assert scored["exact_amount_accuracy"]["correct"] == 2
    assert scored["critical_fail"] is False
    with pytest.raises(ValueError):
        score_suite(docs, {})
    with pytest.raises(ValueError):
        score_suite(docs, {docs[0]["id"]: prediction_from_truth(docs[0]), "extra": "{}"})


def test_percentiles_de_rango_mas_cercano():
    assert nearest_rank_percentile(list(range(1, 101)), 50) == 50
    assert nearest_rank_percentile(list(range(1, 101)), 95) == 95
    assert nearest_rank_percentile([10, 20], 50) == 10
    assert nearest_rank_percentile([10, 20], 95) == 20
    with pytest.raises(ValueError):
        nearest_rank_percentile([], 50)


def test_plan_de_modelos_cabe_en_8_gb_y_el_7b_solo_con_16_gb():
    assert plan_models(8192) == ["qwen2.5vl:3b", "gemma3:4b", "granite3.2-vision:2b"]
    assert plan_models(16383) == ["qwen2.5vl:3b", "gemma3:4b", "granite3.2-vision:2b"]
    assert plan_models(16384) == [
        "qwen2.5vl:3b",
        "qwen2.5vl:7b",
        "gemma3:4b",
        "granite3.2-vision:2b",
    ]
    with pytest.raises(ValueError):
        plan_models(0)


GEMMA_DIGEST_HEX = "68ceab7e468a31c988b44d5a4984a0e21f58c4f7158c6ce29c1804babac38df7"
PREFIXED_DIGEST = "sha256:" + ("ab" * 32)


def test_el_registro_exige_digest_sha256_y_la_descarga_de_vram_es_explicita():
    installed = [
        {"name": "library/gemma3:4b", "digest": PREFIXED_DIGEST},
        {"name": "qwen2.5vl:3b", "digest": "pending"},
    ]
    assert match_registry("gemma3:4b", installed) == {
        "requested": "gemma3:4b",
        "pulled_tag": "library/gemma3:4b",
        "digest": PREFIXED_DIGEST,
    }
    assert match_registry("qwen2.5vl:3b", installed) is None
    assert match_registry("granite3.2-vision:2b", installed) is None
    request = build_vision_request("gemma3:4b", EXTRACTION_PROMPT, "aaaa")
    assert request["options"]["temperature"] == 0
    assert request["messages"][0]["images"] == ["aaaa"]
    assert "246870" not in json.dumps(request)
    assert build_unload_request("gemma3:4b")["keep_alive"] == 0
    with pytest.raises(ValueError):
        build_vision_request("gemma3:4b", EXTRACTION_PROMPT, "data:image/png;base64,aaaa")


def test_el_tope_de_documentos_y_de_minutos():
    assert within_budget(started_s=0, now_s=599, completed=23, max_docs=24, max_minutes=10) is True
    assert within_budget(started_s=0, now_s=600, completed=3, max_docs=24, max_minutes=10) is False
    assert within_budget(started_s=0, now_s=1, completed=24, max_docs=24, max_minutes=10) is False


def test_nvidia_smi_y_ollama_ps_no_inventan_gpu():
    text = "NVIDIA GeForce RTX 5060, 8151, 1024\n"
    parsed = parse_nvidia_smi_csv(text)
    assert parsed == {
        "name": "NVIDIA GeForce RTX 5060",
        "memory_total_mib": 8151,
        "memory_used_mib": 1024,
    }
    two = "NVIDIA Display, 2048, 10\nNVIDIA GeForce RTX 5060, 8151, 400\n"
    assert parse_nvidia_smi_csv(two)["memory_total_mib"] == 8151
    with pytest.raises(ValueError):
        parse_nvidia_smi_csv("")
    assert ollama_reports_gpu("qwen2.5vl:3b  3.2 GB  100% GPU") is True
    assert ollama_reports_gpu("qwen2.5vl:3b  3.2 GB  100% CPU") is False
    assert ollama_reports_gpu("") is False


def test_el_informe_exige_fracciones_reales_y_mantiene_e08_en_no_go():
    docs = truth_docs()[:1]
    metrics = score_suite(
        docs,
        perfect(docs),
        latencies_ms={docs[0]["id"]: 812},
    )
    report = assemble_benchmark_report(
        gpu_name="NVIDIA GeForce RTX 5060",
        vram_total_mib=8151,
        vram_peak_mb=4100,
        seed=42,
        max_docs_per_model=24,
        max_minutes_per_model=10,
        model_runs=[
            {
                "requested": "gemma3:4b",
                "status": "scored",
                "pulled_tag": "gemma3:4b",
                "digest": PREFIXED_DIGEST,
                "docs_scored": 1,
                "docs_not_scored": [],
                "stopped_early": False,
                "vram_peak_mb": 4100,
                "metrics": metrics,
            },
            {
                "requested": "granite3.2-vision:2b",
                "status": "skipped_registry",
                "pulled_tag": None,
                "digest": None,
                "docs_scored": 0,
                "docs_not_scored": [],
                "stopped_early": False,
                "vram_peak_mb": None,
                "metrics": None,
                "detail": "el pull no devolvió digest",
            },
        ],
    )
    assert report["synthetic_only"] is True
    assert report["paid_api_invoked"] is False
    assert report["e08_p2_attempt_4"] == "NO-GO" == E08_P2_ATTEMPT_4
    markdown = render_markdown(report)
    assert "synthetic_only: true" in markdown
    assert "paid_api_invoked: false" in markdown
    assert "E08-P2 / Attempt 4: NO-GO" in markdown
    assert "3/3" in markdown
    assert PREFIXED_DIGEST in markdown
    assert "omitido (skipped_registry)" in markdown
    assert "4100" in markdown
    forged = dict(report["models"][0]["metrics"])
    forged["exact_amount_accuracy"] = {"correct": 1, "total": 2, "rate_milli": 999}
    bad_run = dict(report["models"][0])
    bad_run["metrics"] = forged
    with pytest.raises(ValueError):
        assemble_benchmark_report(
            gpu_name="NVIDIA GeForce RTX 5060",
            vram_total_mib=8151,
            vram_peak_mb=1,
            seed=42,
            max_docs_per_model=24,
            max_minutes_per_model=10,
            model_runs=[bad_run],
        )
    skipped_with_score = dict(report["models"][1])
    skipped_with_score["metrics"] = metrics
    with pytest.raises(ValueError):
        assemble_benchmark_report(
            gpu_name="NVIDIA GeForce RTX 5060",
            vram_total_mib=8151,
            vram_peak_mb=None,
            seed=42,
            max_docs_per_model=24,
            max_minutes_per_model=10,
            model_runs=[skipped_with_score],
        )


def test_el_digest_de_api_tags_sin_prefijo_no_omite_el_modelo():
    """Ollama /api/tags devuelve 64 hex sin el prefijo sha256:."""
    payload = {
        "models": [
            {
                "name": "gemma3:4b",
                "model": "gemma3:4b",
                "modified_at": "2026-12-22T12:00:00Z",
                "size": 3338801804,
                "digest": GEMMA_DIGEST_HEX,
                "details": {"family": "gemma3", "parameter_size": "4.3B"},
            }
        ]
    }
    installed = models_from_tags_payload(payload)
    resolved = match_registry("gemma3:4b", installed)
    assert resolved is not None
    assert resolved["pulled_tag"] == "gemma3:4b"
    assert resolved["digest"] == f"sha256:{GEMMA_DIGEST_HEX}"
    assert normalize_digest(GEMMA_DIGEST_HEX) == f"sha256:{GEMMA_DIGEST_HEX}"
    assert normalize_digest(f"sha256:{GEMMA_DIGEST_HEX}") == f"sha256:{GEMMA_DIGEST_HEX}"
    status = "skipped_registry" if resolved is None else "ready"
    assert status != "skipped_registry"

    by_model_only = models_from_tags_payload(
        {"models": [{"model": "gemma3:4b", "digest": GEMMA_DIGEST_HEX}]}
    )
    assert match_registry("gemma3:4b", by_model_only)["digest"] == f"sha256:{GEMMA_DIGEST_HEX}"
    latest = [{"name": "gemma3:latest", "model": "gemma3:latest", "digest": GEMMA_DIGEST_HEX}]
    assert match_registry("gemma3", latest)["pulled_tag"] == "gemma3:latest"
    assert match_registry("gemma3:latest", [{"name": "gemma3", "digest": GEMMA_DIGEST_HEX}]) is not None
    assert match_registry("gemma3:4b", latest) is None


def test_un_pull_fallido_conserva_el_codigo_y_las_ultimas_lineas():
    detail = pull_failure_detail(
        1,
        stdout='{"error":"pull model manifest: file does not exist"}',
        stderr="Error: pull model manifest: file does not exist\n",
    )
    assert "código 1" in detail
    assert "file does not exist" in detail
    miss = registry_miss_detail(
        "gemma3:4b",
        [{"name": "gemma3:4b", "model": "gemma3:4b", "digest": "pending"}],
    )
    assert "digest no es 64 hex" in miss
    assert "pending" in miss
    assert "sin digest sha256 tras el pull" not in miss
