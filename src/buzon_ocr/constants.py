"""Constantes compartidas del benchmark sintético del Buzón de Kort."""

from __future__ import annotations

SCHEMA_SYNTH = "kort.buzon.synth.v1"
SCHEMA_REPORT = "kort.buzon.ocr_benchmark.v1"
SIN_DATO = "SIN_DATO"
DEFAULT_SEED = 42
SUITE_SIZE = 24
NUMERIC_FIELDS = ("subtotal_cents", "tax_cents", "total_cents")
LOCALES = ("es", "fr", "nl")
DOCUMENT_TYPES = ("factura", "nomina", "extracto")
SUITE_ROLES = ("factura", "nomina", "extracto", "sin_dato", "mobile_photo")
E08_P2_ATTEMPT_4 = "NO-GO"
SEALED_SPLIT_NAMES = (
    "test_final_independent.jsonl",
    "m04_p1_blind_test.jsonl",
)
DEFAULT_MAX_DOCS = 24
DEFAULT_MAX_MINUTES = 10
LARGE_VRAM_MIB = 16 * 1024
OUTPUT_JSON_NAME = "kort_buzon_ocr_benchmark.json"
OUTPUT_MD_NAME = "kort_buzon_ocr_benchmark.md"
