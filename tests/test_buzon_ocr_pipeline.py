"""Parser monetario ES/BE/FR/NL, reglas de extracto y validador aritmético."""

from __future__ import annotations

import json

import pytest

from buzon_ocr.constants import SIN_DATO
from buzon_ocr.pipeline import (
    EXTRACTION_PROMPT_V2,
    UnparseableAmount,
    apply_document_rules,
    extract_ocr_amounts,
    ocr_amounts_conflict,
    parse_money_to_cents,
    process_model_output,
    prompt_for_mode,
    validate_accounting,
)
from buzon_ocr.prompt import EXTRACTION_PROMPT


def test_el_prompt_v2_pide_euros_impresos_y_no_centimos():
    assert SIN_DATO in EXTRACTION_PROMPT_V2
    assert "TAL CUAL" in EXTRACTION_PROMPT_V2
    assert "Nunca multipliques por 100" in EXTRACTION_PROMPT_V2
    assert "1.250,00 €" in EXTRACTION_PROMPT_V2
    assert "céntimos enteros" in EXTRACTION_PROMPT
    assert prompt_for_mode("vlm_v1_raw") == EXTRACTION_PROMPT
    assert prompt_for_mode("vlm_v2_deterministic") == EXTRACTION_PROMPT_V2
    mixed = prompt_for_mode("ocr_plus_vlm_v2", "TOTAL 27,50 €")
    assert "TOTAL 27,50 €" in mixed
    with pytest.raises(ValueError):
        prompt_for_mode("modo_inventado")


@pytest.mark.parametrize(
    ("raw", "cents"),
    [
        ("1.250,00 €", 125000),
        ("1 250,00", 125000),
        ("1\u00a0250,00", 125000),
        ("1250.00", 125000),
        ("-45,50", -4550),
        ("-45.50", -4550),
        ("0,00 €", 0),
        ("€ 12,30", 1230),
        ("1.250", 125000),
        ("1250,5", 125050),
        ("+25,00 €", 2500),
        ("1,250.00", 125000),
        (SIN_DATO, None),
        (None, None),
    ],
)
def test_el_parser_decimal_cubre_formatos_es_be_fr_nl(raw, cents):
    assert parse_money_to_cents(raw) == cents


def test_el_parser_rechaza_basura_y_decimales_de_mas():
    with pytest.raises(UnparseableAmount):
        parse_money_to_cents("doce euros")
    with pytest.raises(UnparseableAmount):
        parse_money_to_cents("12,345")
    with pytest.raises(UnparseableAmount):
        parse_money_to_cents(True)


def test_extracto_normaliza_tax_cero_a_none_salvo_impuesto_explicito():
    subtotal, tax, total = apply_document_rules(
        "extracto",
        subtotal_cents=150000,
        tax_cents=0,
        total_cents=165165,
        tax_raw=0,
    )
    assert (subtotal, tax, total) == (150000, None, 165165)
    kept = apply_document_rules(
        "extracto",
        subtotal_cents=150000,
        tax_cents=2100,
        total_cents=165165,
        tax_raw="21,00 €",
    )
    assert kept[1] == 2100
    unchanged = apply_document_rules(
        "factura",
        subtotal_cents=10000,
        tax_cents=0,
        total_cents=10000,
        tax_raw=0,
    )
    assert unchanged[1] == 0


def test_el_validador_aritmetico_marca_descuadre_y_campo_ausente():
    ok, reasons = validate_accounting(
        "factura",
        subtotal_cents=125000,
        tax_cents=26250,
        total_cents=151250,
    )
    assert ok is False
    assert reasons == []
    mismatch, mismatch_reasons = validate_accounting(
        "factura",
        subtotal_cents=125000,
        tax_cents=26250,
        total_cents=151251,
    )
    assert mismatch is True
    assert mismatch_reasons == ["AMOUNT_MISMATCH"]
    missing, missing_reasons = validate_accounting(
        "factura",
        subtotal_cents=125000,
        tax_cents=26250,
        total_cents=None,
    )
    assert "MISSING_REQUIRED_FIELD" in missing_reasons
    nomina_ok, nomina_reasons = validate_accounting(
        "nomina",
        subtotal_cents=210000,
        tax_cents=44835,
        total_cents=165165,
    )
    assert nomina_ok is False
    unparsed, unparsed_reasons = validate_accounting(
        "ticket",
        subtotal_cents=None,
        tax_cents=None,
        total_cents=None,
        unparseable_fields=("total_cents",),
    )
    assert "UNPARSEABLE_AMOUNT" in unparsed_reasons
    conflict, conflict_reasons = validate_accounting(
        "factura",
        subtotal_cents=100,
        tax_cents=21,
        total_cents=121,
        ocr_conflict=True,
    )
    assert conflict_reasons == ["OCR_CONFLICT"]


def _v2_json(**overrides) -> str:
    payload = {
        "document_type": "factura",
        "currency": "EUR",
        "issue_date": "2026-01-15",
        "supplier_or_issuer": "Energía Sintética Norte S.L.",
        "subtotal": "1.250,00 €",
        "tax": "262,50 €",
        "total": "1.512,50 €",
        "missing_fields": [],
    }
    payload.update(overrides)
    return json.dumps(payload, ensure_ascii=False)


def test_vlm_v2_parsea_euros_y_no_pide_revision_si_cuadra():
    result = process_model_output(_v2_json(), mode="vlm_v2_deterministic")
    assert result.json_valid is True
    assert result.subtotal_cents == 125000
    assert result.tax_cents == 26250
    assert result.total_cents == 151250
    assert result.needs_human_review is False
    scored = json.loads(result.as_scoring_text())
    assert scored["total_cents"] == 151250


def test_vlm_v2_corrige_el_falso_cero_del_extracto_y_detecta_euros_como_centimos():
    raw = _v2_json(
        document_type="extracto",
        subtotal="1.500,00 €",
        tax=0,
        total="1.651,65 €",
        missing_fields=["tax"],
    )
    result = process_model_output(raw, mode="vlm_v2_deterministic")
    assert result.tax_cents is None
    assert result.needs_human_review is False

    confused = process_model_output(
        json.dumps({
            "document_type": "factura",
            "currency": "EUR",
            "issue_date": "2026-01-15",
            "supplier_or_issuer": "Energía Sintética Norte S.L.",
            "subtotal_cents": 1250,
            "tax_cents": 263,
            "total_cents": 1513,
            "missing_fields": [],
        }),
        mode="vlm_v1_raw",
    )
    assert confused.total_cents == 1513
    assert confused.needs_human_review is False


def test_ocr_plus_vlm_marca_conflicto_si_tesseract_no_ve_el_importe():
    ocr = "FACTURA SINTETICA\nBase imponible: 1.250,00 €\nIVA 21 %: 262,50 €\nTOTAL: 1.512,50 €\n"
    assert 151250 in extract_ocr_amounts(ocr)
    matched = process_model_output(_v2_json(), mode="ocr_plus_vlm_v2", ocr_text=ocr)
    assert matched.needs_human_review is False
    conflicted = process_model_output(
        _v2_json(total="1.512,51 €"),
        mode="ocr_plus_vlm_v2",
        ocr_text=ocr,
    )
    assert "OCR_CONFLICT" in conflicted.review_reasons
    assert ocr_amounts_conflict(
        ocr,
        subtotal_cents=125000,
        tax_cents=26250,
        total_cents=151251,
    )


def test_un_importe_ilegible_dispara_unparseable_y_revision():
    result = process_model_output(_v2_json(total="ilegible"), mode="vlm_v2_deterministic")
    assert result.total_cents is None
    assert "UNPARSEABLE_AMOUNT" in result.review_reasons
    assert result.needs_human_review is True
