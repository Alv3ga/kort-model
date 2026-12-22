"""Generación determinista de los 24 PNG sintéticos del Buzón de Kort."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from PIL import Image

from buzon_ocr.catalog import build_catalog
from buzon_ocr.cli import main
from buzon_ocr.constants import E08_P2_ATTEMPT_4
from buzon_ocr.generate import (
    PAGE_HEIGHT,
    PAGE_WIDTH,
    document_text,
    render_png_bytes,
    write_suite,
)
from buzon_ocr.money import amount_tokens, exact_percent, format_eur, format_signed_eur

ROOT = Path(__file__).resolve().parents[1]
IBAN = re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b")
NIF = re.compile(r"\b\d{8}[A-Z]\b")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


def test_formato_europeo_y_porcentaje_exacto():
    assert format_eur(123456, "es") == "1.234,56 €"
    assert format_eur(123456, "nl") == "1.234,56 €"
    assert format_eur(123456, "fr") == "1\u00a0234,56\u00a0€"
    assert format_eur(-90000, "es") == "-900,00 €"
    assert format_eur(50, "es") == "0,50 €"
    assert format_eur(0, "fr") == "0,00\u00a0€"
    assert format_signed_eur(2500, "es") == "+25,00 €"
    assert format_signed_eur(-2500, "nl") == "-25,00 €"
    assert exact_percent(125000, 21) == 26250
    with pytest.raises(ValueError):
        exact_percent(123456, 21)


def test_el_catalogo_tiene_24_documentos_sinteticos_en_tres_idiomas():
    documents = build_catalog()
    assert len(documents) == 24
    assert len({doc.doc_id for doc in documents}) == 24
    assert {doc.locale for doc in documents} == {"es", "fr", "nl"}
    counts: dict[str, int] = {}
    for doc in documents:
        counts[doc.suite_role] = counts.get(doc.suite_role, 0) + 1
        assert doc.doc_id.startswith("SYNTH-")
        assert doc.fiscal_id.startswith("ID-FISCAL-SINTETICO-")
    assert counts == {
        "factura": 8,
        "nomina": 6,
        "extracto": 6,
        "sin_dato": 2,
        "mobile_photo": 2,
    }
    rotations = {doc.rotation_deg for doc in documents if doc.suite_role == "mobile_photo"}
    assert rotations == {-2.5, 2.5}


def test_la_aritmetica_impresa_cuadra_al_centimo():
    for doc in build_catalog():
        if doc.document_type == "nomina":
            assert doc.tax_cents == doc.irpf_cents + doc.social_cents
            assert doc.total_cents == doc.subtotal_cents - doc.tax_cents
        if doc.document_type == "extracto":
            assert doc.tax_cents is None
            assert doc.missing_fields == ("tax_cents",)
            assert doc.total_cents == doc.subtotal_cents + sum(txn.amount_cents for txn in doc.transactions)
            assert any(txn.amount_cents > 0 for txn in doc.transactions)
            assert any(txn.amount_cents < 0 for txn in doc.transactions)


def test_los_campos_redactados_no_imprimen_la_cifra_retenida():
    by_id = {doc.doc_id: doc for doc in build_catalog()}
    missing_total = by_id["SYNTH-ES-008"]
    withheld_total = missing_total.subtotal_cents + missing_total.tax_cents
    text = document_text(missing_total)
    assert missing_total.total_cents is None
    assert "total_cents" in missing_total.missing_fields
    assert "[CAMPO AUSENTE]" in text
    assert format_eur(withheld_total, "es") not in text
    assert str(withheld_total) not in text
    assert format_eur(missing_total.subtotal_cents, "es") in text
    assert format_eur(missing_total.tax_cents, "es") in text

    missing_tax = by_id["SYNTH-FR-008"]
    withheld_tax = missing_tax.total_cents - missing_tax.subtotal_cents
    french = document_text(missing_tax)
    assert missing_tax.tax_cents is None
    assert missing_tax.tax_percent is None
    assert "[CHAMP ABSENT]" in french
    assert format_eur(withheld_tax, "fr") not in amount_tokens(french)
    assert str(withheld_tax) not in french
    assert format_eur(missing_tax.subtotal_cents, "fr") in french
    assert format_eur(missing_tax.total_cents, "fr") in french


def test_no_hay_iban_nif_email_ni_marcas_reales():
    for doc in build_catalog():
        text = document_text(doc)
        assert IBAN.search(text) is None
        assert NIF.search(text) is None
        assert EMAIL.search(text) is None
        assert "SYNTH" in text
        assert "sintético" in text.casefold() or "synth" in text.casefold() or "fict" in text.casefold()


def test_una_factura_muestra_el_formato_europeo_completo():
    by_id = {doc.doc_id: doc for doc in build_catalog()}
    spanish = document_text(by_id["SYNTH-ES-003"])
    assert "2.468,70 €" in spanish
    assert "246,87 €" in spanish
    assert "2.715,57 €" in spanish
    french = document_text(by_id["SYNTH-FR-003"])
    assert "1\u00a0500,50\u00a0€" in french
    assert "90,03\u00a0€" in french
    assert "Identifiant:" in french
    assert "Devise: EUR" in french
    dutch = document_text(by_id["SYNTH-NL-005"])
    assert "Identificatie:" in dutch
    assert "Valuta: EUR" in dutch
    assert "Nummer:" in dutch


def test_el_png_es_determinista_y_la_foto_movil_depende_de_la_semilla():
    documents = build_catalog()
    clean = documents[0]
    mobile = next(doc for doc in documents if doc.doc_id == "SYNTH-ES-009")
    mobile_index = documents.index(mobile)
    assert render_png_bytes(clean, seed=42, index=0) == render_png_bytes(clean, seed=99, index=0)
    first = render_png_bytes(mobile, seed=42, index=mobile_index)
    assert first == render_png_bytes(mobile, seed=42, index=mobile_index)
    assert first != render_png_bytes(mobile, seed=99, index=mobile_index)
    assert first.startswith(b"\x89PNG\r\n\x1a\n")


def test_write_suite_escribe_24_png_y_verdad_sintetica(tmp_path: Path):
    manifest = write_suite(tmp_path, seed=42)
    assert manifest["document_count"] == 24
    assert manifest["seed"] == 42
    assert manifest["synthetic_only"] is True
    assert manifest["paid_api_invoked"] is False
    assert manifest["training_performed"] is False
    assert manifest["e08_p2_attempt_4"] == E08_P2_ATTEMPT_4 == "NO-GO"
    saved = json.loads((tmp_path / "ground_truth.json").read_text(encoding="utf-8"))
    assert saved["documents"][0]["id"] == "SYNTH-ES-001"
    assert "118580" not in (tmp_path / "ground_truth.json").read_text(encoding="utf-8")
    for doc in saved["documents"]:
        for field in ("subtotal_cents", "tax_cents", "total_cents"):
            assert doc[field] is None or type(doc[field]) is int
        image = Image.open(tmp_path / doc["png"])
        assert image.mode == "RGB"
        assert image.size[0] >= 200 and image.size[1] >= 200
    clean = Image.open(tmp_path / "SYNTH-ES-001.png")
    mobile = Image.open(tmp_path / "SYNTH-ES-009.png")
    assert clean.size == (PAGE_WIDTH, PAGE_HEIGHT)
    assert mobile.size != clean.size
    colors = clean.getcolors(maxcolors=500_000)
    assert colors is not None
    painted = sum(count for count, color in colors if color != (252, 251, 247))
    assert painted > 1000


def test_la_cli_genera_el_lote(tmp_path: Path):
    assert main(["--out", str(tmp_path), "--seed", "42"]) == 0
    assert (tmp_path / "ground_truth.json").is_file()
    assert len(list(tmp_path.glob("SYNTH-*.png"))) == 24


def test_semilla_invalida():
    with pytest.raises(ValueError):
        write_suite("/tmp/kort-buzon-seed-invalida", seed=-1)
    with pytest.raises(ValueError):
        write_suite("/tmp/kort-buzon-seed-invalida", seed=True)  # type: ignore[arg-type]
