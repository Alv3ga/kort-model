"""Suite sintética v2: 60 documentos, trazabilidad con los 24 base y cero PII."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from PIL import Image

from buzon_ocr.catalog import build_catalog
from buzon_ocr.catalog_v2 import build_catalog_v2
from buzon_ocr.cli import main
from buzon_ocr.constants import BELGIAN_STRUCTURED_COMM_EXAMPLE, E08_P2_ATTEMPT_4
from buzon_ocr.generate import render_png_bytes
from buzon_ocr.generate_v2 import document_text_v2, render_png_bytes_v2, write_suite_v2
from buzon_ocr.money import format_eur

IBAN = re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b")
NIF = re.compile(r"\b\d{8}[A-Z]\b")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


def test_el_catalogo_v2_tiene_60_documentos_y_conserva_los_24_base():
    documents = build_catalog_v2()
    base = build_catalog()
    assert len(documents) == 60
    assert [doc.doc_id for doc in documents[:24]] == [doc.doc_id for doc in base]
    assert [doc.total_cents for doc in documents[:24]] == [doc.total_cents for doc in base]
    assert {doc.locale for doc in documents} == {"es", "be", "fr", "nl"}
    assert sum(1 for doc in documents if doc.origin == "v2_hard") == 36
    kinds = {doc.ticket_kind for doc in documents if doc.ticket_kind}
    assert kinds == {"supermercado", "combustible", "farmacia"}
    assert any(doc.structured_communication == BELGIAN_STRUCTURED_COMM_EXAMPLE for doc in documents)
    visuals = {doc.visual for doc in documents if doc.origin == "v2_hard"}
    assert {"rotation", "shadow", "faint", "low_contrast"} <= visuals
    assert any(doc.layout == "multiposition" for doc in documents)
    assert any(doc.document_type == "nomina" and doc.locale == "be" for doc in documents)
    assert any(doc.document_type == "extracto" and doc.origin == "v2_hard" for doc in documents)
    assert any(doc.suite_role == "sin_dato" and doc.origin == "v2_hard" for doc in documents)


def test_los_png_base_siguen_siendo_los_de_v1_y_el_lote_es_determinista():
    documents = build_catalog_v2()
    base = build_catalog()
    assert render_png_bytes_v2(documents[0], seed=42, index=0) == render_png_bytes(base[0], seed=42, index=0)
    mobile = documents[22]
    assert mobile.doc_id == "SYNTH-ES-009"
    assert render_png_bytes_v2(mobile, seed=42, index=22) == render_png_bytes(base[22], seed=42, index=22)
    hard = next(doc for doc in documents if doc.doc_id == "SYNTH-V2-ES-V01")
    first = render_png_bytes_v2(hard, seed=42, index=32)
    assert first == render_png_bytes_v2(hard, seed=42, index=32)
    assert first != render_png_bytes_v2(hard, seed=99, index=32)


def test_write_suite_v2_escribe_60_png_sinteticos(tmp_path: Path):
    manifest = write_suite_v2(tmp_path, seed=42)
    assert manifest["document_count"] == 60
    assert manifest["schema"] == "kort.buzon.synth.v2"
    assert manifest["seed"] == 42
    assert manifest["synthetic_only"] is True
    assert manifest["paid_api_invoked"] is False
    assert manifest["training_performed"] is False
    assert manifest["e08_p2_attempt_4"] == E08_P2_ATTEMPT_4 == "NO-GO"
    saved = json.loads((tmp_path / "ground_truth.json").read_text(encoding="utf-8"))
    assert saved["documents"][0]["id"] == "SYNTH-ES-001"
    assert saved["documents"][24]["id"] == "SYNTH-V2-ES-T01"
    for doc in saved["documents"]:
        image = Image.open(tmp_path / doc["png"])
        assert image.mode == "RGB"
        assert image.size[0] >= 200 and image.size[1] >= 200
        for field in ("subtotal_cents", "tax_cents", "total_cents"):
            assert doc[field] is None or type(doc[field]) is int


def test_no_hay_iban_nif_email_ni_marcas_reales_en_v2():
    for doc in build_catalog_v2():
        text = document_text_v2(doc)
        assert IBAN.search(text) is None
        assert NIF.search(text) is None
        assert EMAIL.search(text) is None
        assert "SYNTH" in text
        folded = text.casefold()
        assert "sintét" in folded or "synth" in folded or "fict" in folded


def test_el_ticket_belga_y_la_comunicacion_estructurada_quedan_impresos():
    by_id = {doc.doc_id: doc for doc in build_catalog_v2()}
    ticket = document_text_v2(by_id["SYNTH-V2-BE-T01"])
    assert "TICKET SINTÉTICO" in ticket
    assert format_eur(by_id["SYNTH-V2-BE-T01"].total_cents, "be") in ticket
    invoice = document_text_v2(by_id["SYNTH-V2-BE-C01"])
    assert BELGIAN_STRUCTURED_COMM_EXAMPLE in invoice
    redacted = document_text_v2(by_id["SYNTH-V2-FR-S01"])
    assert "[CHAMP ABSENT]" in redacted
    assert by_id["SYNTH-V2-FR-S01"].subtotal_cents is None


def test_la_cli_v2_genera_el_lote(tmp_path: Path):
    assert main(["--out", str(tmp_path), "--seed", "42", "--suite", "v2"]) == 0
    assert len(list(tmp_path.glob("SYNTH-*.png"))) == 60


def test_semilla_invalida_v2():
    with pytest.raises(ValueError):
        write_suite_v2("/tmp/kort-buzon-v2-seed-invalida", seed=-1)
