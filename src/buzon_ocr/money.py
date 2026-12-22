"""Importes en céntimos enteros y formato europeo, sin redondeos ocultos."""

from __future__ import annotations

import re

from buzon_ocr.constants import LOCALES_V2

_AMOUNT_TOKEN = re.compile(r"[+-]?(?:\d{1,3}(?:[.\u00a0]\d{3})+|\d+),\d{2}\s?\u20ac")
_NUMERIC_TOKEN = re.compile(
    r"^[+-]?(?:\d{1,3}(?:[.\s\u00a0]\d{3})+|\d+)(?:[.,]\d+)?$"
)


def exact_percent(amount_cents: int, percent: int) -> int:
    """Devuelve `amount * percent / 100` solo cuando el resultado es un céntimo entero."""
    if isinstance(amount_cents, bool) or not isinstance(amount_cents, int):
        raise TypeError("amount_cents debe ser int")
    if isinstance(percent, bool) or not isinstance(percent, int):
        raise TypeError("percent debe ser int")
    if amount_cents < 0 or percent < 0:
        raise ValueError("la base y el porcentaje no pueden ser negativos")
    product = amount_cents * percent
    if product % 100 != 0:
        raise ValueError(
            f"{amount_cents} céntimos al {percent} % no cae en un céntimo entero"
        )
    return product // 100


def group_thousands(euros: int, separator: str) -> str:
    if euros < 0:
        raise ValueError("euros debe ser >= 0")
    digits = str(euros)
    chunks: list[str] = []
    while digits:
        chunks.append(digits[-3:])
        digits = digits[:-3]
    return separator.join(reversed(chunks))


def format_eur(cents: int, locale: str) -> str:
    """Formatea céntimos con coma decimal. ES/NL usan punto de miles; FR, espacio fino."""
    if isinstance(cents, bool) or not isinstance(cents, int):
        raise TypeError("cents debe ser int")
    if locale not in LOCALES_V2:
        raise ValueError(f"locale no soportado: {locale}")
    sign = "-" if cents < 0 else ""
    euros, rem = divmod(abs(cents), 100)
    if locale == "fr":
        grouped = group_thousands(euros, "\u00a0")
        return f"{sign}{grouped},{rem:02d}\u00a0€"
    grouped = group_thousands(euros, ".")
    return f"{sign}{grouped},{rem:02d} €"


def format_signed_eur(cents: int, locale: str) -> str:
    rendered = format_eur(cents, locale)
    if cents > 0:
        return f"+{rendered}"
    return rendered


def amount_tokens(text: str) -> list[str]:
    return _AMOUNT_TOKEN.findall(text)


def looks_numeric(value: str) -> bool:
    """True si el texto es una cifra, con o sin símbolo de euro y separadores europeos."""
    token = value.strip().replace("€", "").replace("EUR", "").strip()
    if not token or token.upper() == "SIN_DATO":
        return False
    return _NUMERIC_TOKEN.fullmatch(token) is not None
