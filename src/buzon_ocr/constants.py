"""Constantes compartidas del benchmark sintético del Buzón de Kort."""

from __future__ import annotations

SCHEMA_SYNTH = "kort.buzon.synth.v1"
SCHEMA_REPORT = "kort.buzon.ocr_benchmark.v1"
SCHEMA_SYNTH_V2 = "kort.buzon.synth.v2"
SCHEMA_REPORT_V2 = "kort.buzon.ocr_benchmark.v2"
SIN_DATO = "SIN_DATO"
DEFAULT_SEED = 42
SUITE_SIZE = 24
SUITE_SIZE_V2 = 60
NUMERIC_FIELDS = ("subtotal_cents", "tax_cents", "total_cents")
LOCALES = ("es", "fr", "nl")
LOCALES_V2 = ("es", "be", "fr", "nl")
DOCUMENT_TYPES = ("factura", "nomina", "extracto")
DOCUMENT_TYPES_V2 = ("factura", "nomina", "extracto", "ticket")
SUITE_ROLES = ("factura", "nomina", "extracto", "sin_dato", "mobile_photo")
SUITE_ROLES_V2 = (
    "factura",
    "nomina",
    "extracto",
    "sin_dato",
    "mobile_photo",
    "ticket",
    "hard_photo",
)
PIPELINE_MODES = ("vlm_v1_raw", "vlm_v2_deterministic", "ocr_plus_vlm_v2")
REVIEW_REASONS = (
    "AMOUNT_MISMATCH",
    "MISSING_REQUIRED_FIELD",
    "UNPARSEABLE_AMOUNT",
    "OCR_CONFLICT",
)
E08_P2_ATTEMPT_4 = "NO-GO"
SEALED_SPLIT_NAMES = (
    "test_final_independent.jsonl",
    "m04_p1_blind_test.jsonl",
)
DEFAULT_MAX_DOCS = 24
DEFAULT_MAX_MINUTES = 10
DEFAULT_MAX_DOCS_V2 = 60
DEFAULT_MAX_MINUTES_V2 = 25
LARGE_VRAM_MIB = 16 * 1024
OUTPUT_JSON_NAME = "kort_buzon_ocr_benchmark.json"
OUTPUT_MD_NAME = "kort_buzon_ocr_benchmark.md"
OUTPUT_JSON_NAME_V2 = "kort_buzon_ocr_benchmark_v2.json"
OUTPUT_MD_NAME_V2 = "kort_buzon_ocr_benchmark_v2.md"
BELGIAN_STRUCTURED_COMM_EXAMPLE = "+++090/9337/55493+++"
