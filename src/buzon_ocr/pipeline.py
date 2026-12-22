"""Capa determinista v2: prompt en euros, parser Decimal, reglas y validador.

El modelo de visión lee el documento. Esta capa no inventa cifras: convierte el
texto impreso a céntimos, aplica reglas por tipo documental y marca revisión
humana cuando la aritmética o el OCR no cuadran.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Literal

from buzon_ocr.constants import (
    DOCUMENT_TYPES_V2,
    NUMERIC_FIELDS,
    PIPELINE_MODES,
    REVIEW_REASONS,
    SIN_DATO,
)
from buzon_ocr.prompt import EXTRACTION_PROMPT

PipelineMode = Literal["vlm_v1_raw", "vlm_v2_deterministic", "ocr_plus_vlm_v2"]
ReviewReason = Literal[
    "AMOUNT_MISMATCH",
    "MISSING_REQUIRED_FIELD",
    "UNPARSEABLE_AMOUNT",
    "OCR_CONFLICT",
]

EXTRACTION_PROMPT_V2 = """Eres el extractor del Buzón de Kort. El documento es 100 % sintético.
Lee únicamente lo que está impreso. Responde solo con un objeto JSON, sin markdown y sin texto alrededor.

Regla de abstención: si un campo no está impreso, está tapado, ilegible o no aplica, escribe "SIN_DATO".
No calcules un campo ausente a partir de los demás. No completes una cifra tachada. Inventar un número es un error.

Los importes van TAL CUAL están impresos, en euros y con el texto visible.
Ejemplos válidos: "1.250,00 €", "1 250,00", "1250.00", "-45,50", "0,00 €".
Nunca multipliques por 100. Nunca conviertas a céntimos. Nunca escribas 125000 si en el papel pone 1.250,00.
Si el importe no consta, el valor es "SIN_DATO". No uses 0 para decir que falta.

Campos y significado:
- document_type: "factura", "nomina", "extracto" o "ticket".
- currency: "EUR" si la moneda impresa es el euro; si no se lee, "SIN_DATO".
- issue_date: fecha impresa en formato YYYY-MM-DD, o "SIN_DATO".
- supplier_or_issuer: proveedor, empresa o entidad impresa, o "SIN_DATO".
- subtotal: factura/ticket = base imponible impresa; nómina = salario bruto impreso; extracto = saldo inicial impreso. Texto en euros o "SIN_DATO".
- tax: factura/ticket = IVA/TVA/btw impreso; nómina = total de retenciones impreso; extracto = "SIN_DATO" salvo que haya un impuesto explícito impreso.
- total: factura/ticket = total impreso; nómina = neto impreso; extracto = saldo final impreso. Texto en euros o "SIN_DATO".
- missing_fields: lista con los nombres subtotal, tax o total que hayas marcado "SIN_DATO".

Esquema:
{"document_type":"factura","currency":"EUR","issue_date":"YYYY-MM-DD","supplier_or_issuer":"...","subtotal":"1.250,00 €","tax":"262,50 €","total":"1.512,50 €","missing_fields":[]}
"""

_CENT_KEYS = {
    "subtotal": "subtotal_cents",
    "tax": "tax_cents",
    "total": "total_cents",
}
_CURRENCY_NOISE = re.compile(r"(?i)(?:eur|euro|euros|€)")
_SPACES = dict.fromkeys(map(ord, " \t\u00a0\u202f\u2009"), None)
_OCR_LANG = {"es": "spa", "fr": "fra", "nl": "nld", "be": "nld+fra"}
_MONEY_TOKEN = re.compile(
    r"[+-]?(?:\d{1,3}(?:[.\s\u00a0\u202f]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*€?"
    r"|[+-]?\d+[.,]\d{2}"
)


class UnparseableAmount(ValueError):
    """El texto no es un importe europeo o anglosajón convertible a céntimos exactos."""


@dataclass(frozen=True)
class ParsedAmount:
    cents: int | None
    absent: bool
    unparseable: bool
    raw: Any


@dataclass(frozen=True)
class PipelineResult:
    mode: str
    payload: dict[str, Any] | None
    json_valid: bool
    json_reason: str
    subtotal_cents: int | None
    tax_cents: int | None
    total_cents: int | None
    needs_human_review: bool
    review_reasons: tuple[str, ...]
    ocr_text: str | None
    raw: str

    def as_scoring_payload(self) -> dict[str, Any]:
        """JSON de céntimos listo para el marcador. Conserva la abstención como SIN_DATO."""
        source = self.payload or {}
        missing = []
        amounts = {
            "subtotal_cents": self.subtotal_cents,
            "tax_cents": self.tax_cents,
            "total_cents": self.total_cents,
        }
        for field, value in amounts.items():
            if value is None:
                missing.append(field)
        document_type = source.get("document_type", SIN_DATO)
        if document_type == "ticket":
            document_type = "factura"
        return {
            "document_type": document_type if document_type in {"factura", "nomina", "extracto", SIN_DATO} else SIN_DATO,
            "currency": source.get("currency", SIN_DATO),
            "issue_date": source.get("issue_date", SIN_DATO),
            "supplier_or_issuer": source.get("supplier_or_issuer") or SIN_DATO,
            "subtotal_cents": SIN_DATO if self.subtotal_cents is None else self.subtotal_cents,
            "tax_cents": SIN_DATO if self.tax_cents is None else self.tax_cents,
            "total_cents": SIN_DATO if self.total_cents is None else self.total_cents,
            "missing_fields": missing,
            "needs_human_review": self.needs_human_review,
            "review_reasons": list(self.review_reasons),
        }

    def as_scoring_text(self) -> str:
        return json.dumps(self.as_scoring_payload(), ensure_ascii=False)


def parse_money_to_cents(value: Any) -> int | None:
    """Convierte un importe impreso a céntimos enteros. SIN_DATO y null quedan en None."""
    parsed = parse_amount(value)
    if parsed.unparseable:
        raise UnparseableAmount(f"importe no convertible: {value!r}")
    return parsed.cents


def parse_amount(value: Any) -> ParsedAmount:
    if value is None:
        return ParsedAmount(None, True, False, value)
    if isinstance(value, bool):
        return ParsedAmount(None, False, True, value)
    if isinstance(value, int):
        return ParsedAmount(value * 100, False, False, value)
    if isinstance(value, float):
        try:
            decimal_value = Decimal(str(value))
        except InvalidOperation:
            return ParsedAmount(None, False, True, value)
        return _decimal_euros_to_cents(decimal_value, value)
    if not isinstance(value, str):
        return ParsedAmount(None, False, True, value)
    text = value.strip()
    if not text or text == SIN_DATO or text.casefold() == "sin_dato":
        absent = text == SIN_DATO or not text or text.casefold() == "sin_dato"
        if text.casefold() == "sin_dato" and text != SIN_DATO:
            return ParsedAmount(None, True, False, value)
        return ParsedAmount(None, absent, False, value)
    try:
        cents = _parse_money_text(text)
    except UnparseableAmount:
        return ParsedAmount(None, False, True, value)
    return ParsedAmount(cents, False, False, value)


def parse_cents_field(value: Any) -> ParsedAmount:
    """Lee un campo v1 en céntimos: entero, SIN_DATO/null, o texto monetario."""
    if value is None:
        return ParsedAmount(None, True, False, value)
    if isinstance(value, bool):
        return ParsedAmount(None, False, True, value)
    if isinstance(value, int):
        return ParsedAmount(value, False, False, value)
    if isinstance(value, float):
        if not value.is_integer():
            return ParsedAmount(None, False, True, value)
        return ParsedAmount(int(value), False, False, value)
    if isinstance(value, str):
        text = value.strip()
        if text == SIN_DATO or text.casefold() == "sin_dato" or not text:
            return ParsedAmount(None, True, False, value)
        if re.fullmatch(r"[+-]?\d+", text):
            return ParsedAmount(int(text), False, False, value)
        return parse_amount(value)
    return ParsedAmount(None, False, True, value)


def apply_document_rules(
    document_type: str | None,
    *,
    subtotal_cents: int | None,
    tax_cents: int | None,
    total_cents: int | None,
    tax_raw: Any = None,
) -> tuple[int | None, int | None, int | None]:
    """En extracto, tax_cents no aplica: 0, SIN_DATO o ausencia pasan a None salvo impuesto explícito."""
    if document_type != "extracto":
        return subtotal_cents, tax_cents, total_cents
    if _explicit_tax(tax_cents, tax_raw):
        return subtotal_cents, tax_cents, total_cents
    return subtotal_cents, None, total_cents


def validate_accounting(
    document_type: str | None,
    *,
    subtotal_cents: int | None,
    tax_cents: int | None,
    total_cents: int | None,
    unparseable_fields: tuple[str, ...] = (),
    ocr_conflict: bool = False,
) -> tuple[bool, list[str]]:
    reasons: list[str] = []
    if unparseable_fields:
        reasons.append("UNPARSEABLE_AMOUNT")
    if _missing_required(document_type, subtotal_cents, tax_cents, total_cents):
        reasons.append("MISSING_REQUIRED_FIELD")
    if _amount_mismatch(document_type, subtotal_cents, tax_cents, total_cents):
        reasons.append("AMOUNT_MISMATCH")
    if ocr_conflict:
        reasons.append("OCR_CONFLICT")
    ordered = [reason for reason in REVIEW_REASONS if reason in reasons]
    return bool(ordered), ordered


def extract_ocr_amounts(ocr_text: str) -> tuple[int, ...]:
    if not isinstance(ocr_text, str) or not ocr_text.strip():
        return ()
    found: list[int] = []
    seen: set[int] = set()
    for match in _MONEY_TOKEN.finditer(ocr_text):
        token = match.group(0)
        parsed = parse_amount(token)
        if parsed.cents is None or parsed.unparseable:
            continue
        if parsed.cents not in seen:
            seen.add(parsed.cents)
            found.append(parsed.cents)
    return tuple(found)


def ocr_amounts_conflict(
    ocr_text: str | None,
    *,
    subtotal_cents: int | None,
    tax_cents: int | None,
    total_cents: int | None,
) -> bool:
    if ocr_text is None:
        return False
    ocr_amounts = set(extract_ocr_amounts(ocr_text))
    if not ocr_amounts:
        return False
    for value in (subtotal_cents, tax_cents, total_cents):
        if value is None:
            continue
        if value not in ocr_amounts and abs(value) not in ocr_amounts:
            return True
    return False


def run_tesseract(image_path: Path | str, locale: str = "es") -> str:
    binary = shutil.which("tesseract")
    if binary is None:
        raise FileNotFoundError("tesseract no está en el PATH")
    lang = _OCR_LANG.get(locale, "spa")
    completed = subprocess.run(
        [binary, str(image_path), "stdout", "-l", lang, "--psm", "6"],
        check=False,
        capture_output=True,
        text=True,
    )
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        raise RuntimeError(f"tesseract falló ({completed.returncode}): {detail}")
    return completed.stdout


def process_model_output(
    raw: str,
    *,
    mode: str,
    ocr_text: str | None = None,
) -> PipelineResult:
    if mode not in PIPELINE_MODES:
        raise ValueError(f"modo de pipeline desconocido: {mode}")
    if mode == "vlm_v1_raw":
        return _process_v1_raw(raw)
    if mode == "vlm_v2_deterministic":
        return _process_v2(raw, mode=mode, ocr_text=None, cross_check=False)
    if mode == "ocr_plus_vlm_v2":
        return _process_v2(raw, mode=mode, ocr_text=ocr_text, cross_check=True)
    raise ValueError(f"modo de pipeline desconocido: {mode}")


def prompt_for_mode(mode: str, ocr_text: str | None = None) -> str:
    if mode == "vlm_v1_raw":
        return EXTRACTION_PROMPT
    if mode == "vlm_v2_deterministic":
        return EXTRACTION_PROMPT_V2
    if mode == "ocr_plus_vlm_v2":
        extra = ""
        if ocr_text and ocr_text.strip():
            extra = (
                "\nTexto OCR clásico del mismo documento sintético "
                "(úsalo solo como apoyo; no copies cifras que no estén impresas):\n"
                + ocr_text.strip()
                + "\n"
            )
        return EXTRACTION_PROMPT_V2 + extra
    raise ValueError(f"modo de pipeline desconocido: {mode}")


def _process_v1_raw(raw: str) -> PipelineResult:
    payload, valid, reason = _parse_v1_payload(raw if isinstance(raw, str) else "")
    subtotal = tax = total = None
    if payload is not None:
        subtotal = _v1_cents_or_none(payload.get("subtotal_cents"))
        tax = _v1_cents_or_none(payload.get("tax_cents"))
        total = _v1_cents_or_none(payload.get("total_cents"))
    return PipelineResult(
        mode="vlm_v1_raw",
        payload=payload,
        json_valid=valid,
        json_reason=reason,
        subtotal_cents=subtotal,
        tax_cents=tax,
        total_cents=total,
        needs_human_review=False,
        review_reasons=(),
        ocr_text=None,
        raw=raw if isinstance(raw, str) else "",
    )


def _parse_v1_payload(text: str) -> tuple[dict[str, Any] | None, bool, str]:
    if not text.strip():
        return None, False, "vacio"
    raw_object = _extract_json_object(text.strip())
    if raw_object is None:
        return None, False, "sin_objeto"
    try:
        value = json.loads(raw_object)
    except json.JSONDecodeError:
        return None, False, "json_invalido"
    if not isinstance(value, dict):
        return None, False, "no_es_objeto"
    required = (
        "document_type",
        "currency",
        "issue_date",
        "supplier_or_issuer",
        "subtotal_cents",
        "tax_cents",
        "total_cents",
        "missing_fields",
    )
    for key in required:
        if key not in value:
            return value, False, "faltan_claves"
    for field in NUMERIC_FIELDS:
        amount = value[field]
        if amount is None or amount == SIN_DATO:
            continue
        if isinstance(amount, bool) or not isinstance(amount, int):
            return value, False, field
    missing_fields = value["missing_fields"]
    if not isinstance(missing_fields, list) or not all(isinstance(item, str) for item in missing_fields):
        return value, False, "missing_fields"
    return value, True, "ok"


def _process_v2(
    raw: str,
    *,
    mode: str,
    ocr_text: str | None,
    cross_check: bool,
) -> PipelineResult:
    payload, valid, reason = _parse_v2_payload(raw if isinstance(raw, str) else "")
    unparseable: list[str] = []
    amounts: dict[str, int | None] = {field: None for field in NUMERIC_FIELDS}
    raw_tax: Any = None
    document_type = None
    if payload is not None:
        document_type = payload.get("document_type")
        if not isinstance(document_type, str):
            document_type = None
        extracted = _extract_v2_amounts(payload)
        raw_tax = extracted["tax_raw"]
        for printed, cents_name in _CENT_KEYS.items():
            parsed_amount = extracted[printed]
            if parsed_amount.unparseable:
                unparseable.append(cents_name)
                amounts[cents_name] = None
            else:
                amounts[cents_name] = parsed_amount.cents
        subtotal, tax, total = apply_document_rules(
            document_type,
            subtotal_cents=amounts["subtotal_cents"],
            tax_cents=amounts["tax_cents"],
            total_cents=amounts["total_cents"],
            tax_raw=raw_tax,
        )
        amounts["subtotal_cents"] = subtotal
        amounts["tax_cents"] = tax
        amounts["total_cents"] = total
    conflict = False
    if cross_check:
        conflict = ocr_amounts_conflict(
            ocr_text,
            subtotal_cents=amounts["subtotal_cents"],
            tax_cents=amounts["tax_cents"],
            total_cents=amounts["total_cents"],
        )
    needs_review, reasons = validate_accounting(
        document_type,
        subtotal_cents=amounts["subtotal_cents"],
        tax_cents=amounts["tax_cents"],
        total_cents=amounts["total_cents"],
        unparseable_fields=tuple(unparseable),
        ocr_conflict=conflict,
    )
    if payload is None:
        needs_review = True
        if "UNPARSEABLE_AMOUNT" not in reasons and "MISSING_REQUIRED_FIELD" not in reasons:
            reasons = ["MISSING_REQUIRED_FIELD", *reasons]
            needs_review = True
    return PipelineResult(
        mode=mode,
        payload=payload,
        json_valid=valid,
        json_reason=reason,
        subtotal_cents=amounts["subtotal_cents"],
        tax_cents=amounts["tax_cents"],
        total_cents=amounts["total_cents"],
        needs_human_review=needs_review,
        review_reasons=tuple(reasons),
        ocr_text=ocr_text,
        raw=raw if isinstance(raw, str) else "",
    )


def _parse_v2_payload(text: str) -> tuple[dict[str, Any] | None, bool, str]:
    if not text.strip():
        return None, False, "vacio"
    raw_object = _extract_json_object(text.strip())
    if raw_object is None:
        return None, False, "sin_objeto"
    try:
        value = json.loads(raw_object)
    except json.JSONDecodeError:
        return None, False, "json_invalido"
    if not isinstance(value, dict):
        return None, False, "no_es_objeto"
    reason = _schema_reason_v2(value)
    return value, reason == "ok", reason


def _schema_reason_v2(value: dict) -> str:
    has_v2 = all(key in value for key in ("subtotal", "tax", "total"))
    has_v1 = all(key in value for key in NUMERIC_FIELDS)
    if not has_v2 and not has_v1:
        return "faltan_claves"
    for key in ("document_type", "currency", "issue_date", "supplier_or_issuer", "missing_fields"):
        if key not in value:
            return "faltan_claves"
    document_type = value["document_type"]
    if document_type not in DOCUMENT_TYPES_V2 and document_type != SIN_DATO:
        return "document_type"
    if value["currency"] not in {"EUR", SIN_DATO}:
        return "currency"
    supplier = value["supplier_or_issuer"]
    if not isinstance(supplier, str) or not supplier.strip():
        return "supplier_or_issuer"
    missing_fields = value["missing_fields"]
    if not isinstance(missing_fields, list) or not all(isinstance(item, str) for item in missing_fields):
        return "missing_fields"
    return "ok"


def _extract_v2_amounts(payload: dict) -> dict[str, Any]:
    extracted: dict[str, Any] = {}
    for printed, cents_name in _CENT_KEYS.items():
        if printed in payload:
            extracted[printed] = parse_amount(payload[printed])
            extracted[f"{printed}_raw"] = payload[printed]
        elif cents_name in payload:
            extracted[printed] = parse_cents_field(payload[cents_name])
            extracted[f"{printed}_raw"] = payload[cents_name]
        else:
            extracted[printed] = ParsedAmount(None, True, False, None)
            extracted[f"{printed}_raw"] = None
    extracted["tax_raw"] = extracted.get("tax_raw")
    return extracted


def _explicit_tax(tax_cents: int | None, tax_raw: Any) -> bool:
    if tax_cents is None or tax_cents == 0:
        return False
    if tax_raw is None:
        return True
    if isinstance(tax_raw, str) and tax_raw.strip() in {"", SIN_DATO, "0", "0,00", "0.00", "0,00 €"}:
        return False
    return True


def _missing_required(
    document_type: str | None,
    subtotal_cents: int | None,
    tax_cents: int | None,
    total_cents: int | None,
) -> bool:
    if document_type == "extracto":
        return subtotal_cents is None or total_cents is None
    if document_type in {"factura", "ticket", "nomina"}:
        return subtotal_cents is None or tax_cents is None or total_cents is None
    return total_cents is None


def _amount_mismatch(
    document_type: str | None,
    subtotal_cents: int | None,
    tax_cents: int | None,
    total_cents: int | None,
) -> bool:
    if document_type == "extracto":
        return False
    if subtotal_cents is None or tax_cents is None or total_cents is None:
        return False
    if document_type == "nomina":
        return subtotal_cents - tax_cents != total_cents
    if document_type in {"factura", "ticket", None} or document_type == SIN_DATO:
        return subtotal_cents + tax_cents != total_cents
    return subtotal_cents + tax_cents != total_cents


def _v1_cents_or_none(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    return None


def _parse_money_text(text: str) -> int:
    cleaned = _CURRENCY_NOISE.sub("", text).strip()
    cleaned = cleaned.translate(_SPACES)
    if not cleaned:
        raise UnparseableAmount(text)
    sign = 1
    if cleaned[0] in "+-":
        if cleaned[0] == "-":
            sign = -1
        cleaned = cleaned[1:]
    if not cleaned or not re.fullmatch(r"[\d.,]+", cleaned):
        raise UnparseableAmount(text)
    normalized = _normalize_numeric_token(cleaned)
    try:
        amount = Decimal(normalized)
    except InvalidOperation as error:
        raise UnparseableAmount(text) from error
    cents = amount * Decimal(100)
    if cents != cents.to_integral_value():
        raise UnparseableAmount(text)
    return sign * int(cents)


def _normalize_numeric_token(token: str) -> str:
    last_comma = token.rfind(",")
    last_dot = token.rfind(".")
    if last_comma >= 0 and last_dot >= 0:
        if last_comma > last_dot:
            whole = token[:last_comma].replace(".", "").replace(",", "")
            frac = token[last_comma + 1 :]
            return _join_decimal(whole, frac, token)
        whole = token[:last_dot].replace(",", "").replace(".", "")
        frac = token[last_dot + 1 :]
        return _join_decimal(whole, frac, token)
    if last_comma >= 0:
        parts = token.split(",")
        if len(parts) == 2 and 1 <= len(parts[1]) <= 2:
            return _join_decimal(parts[0].replace(".", ""), parts[1], token)
        if len(parts) > 2 and all(part.isdigit() and (index == 0 or len(part) == 3) for index, part in enumerate(parts)):
            return "".join(parts)
        raise UnparseableAmount(token)
    if last_dot >= 0:
        parts = token.split(".")
        if len(parts) == 2 and 1 <= len(parts[1]) <= 2:
            return _join_decimal(parts[0], parts[1], token)
        if len(parts) >= 2 and all(part.isdigit() and (index == 0 or len(part) == 3) for index, part in enumerate(parts)):
            return "".join(parts)
        raise UnparseableAmount(token)
    if not token.isdigit():
        raise UnparseableAmount(token)
    return token


def _join_decimal(whole: str, frac: str, original: str) -> str:
    if not whole.isdigit() or not frac.isdigit() or not 1 <= len(frac) <= 2:
        raise UnparseableAmount(original)
    return f"{whole}.{frac}"


def _decimal_euros_to_cents(amount: Decimal, raw: Any) -> ParsedAmount:
    cents = amount * Decimal(100)
    if cents != cents.to_integral_value():
        return ParsedAmount(None, False, True, raw)
    return ParsedAmount(int(cents), False, False, raw)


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
