"""Catálogo fijo de 24 documentos 100 % sintéticos. La semilla solo afecta al grano fotográfico."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from buzon_ocr.constants import (
    DOCUMENT_TYPES,
    LOCALES,
    SUITE_ROLES,
    SUITE_SIZE,
)
from buzon_ocr.money import exact_percent

Locale = Literal["es", "fr", "nl"]
DocType = Literal["factura", "nomina", "extracto"]
SuiteRole = Literal["factura", "nomina", "extracto", "sin_dato", "mobile_photo"]
Redaction = Literal["total", "tax"]


@dataclass(frozen=True)
class Transaction:
    date: str
    label: str
    amount_cents: int


@dataclass(frozen=True)
class SynthDocument:
    doc_id: str
    locale: Locale
    suite_role: SuiteRole
    document_type: DocType
    supplier_or_issuer: str
    issue_date: str
    document_number: str
    fiscal_id: str
    subtotal_cents: int | None
    tax_cents: int | None
    total_cents: int | None
    missing_fields: tuple[str, ...]
    service_label: str
    period: str | None = None
    tax_percent: int | None = None
    irpf_cents: int | None = None
    social_cents: int | None = None
    transactions: tuple[Transaction, ...] = ()
    rotation_deg: float | None = None
    contrast: float | None = None
    noise_amplitude: int = 0


def _fiscal(doc_id: str) -> str:
    return f"ID-FISCAL-SINTETICO-{doc_id}"


def _invoice(
    doc_id: str,
    locale: Locale,
    supplier: str,
    service_label: str,
    subtotal_cents: int,
    issue_date: str,
    document_number: str,
    tax_percent: int,
    redact: Redaction | None = None,
    total_cents: int | None = None,
    mobile: tuple[float, float, int] | None = None,
) -> SynthDocument:
    if redact == "total":
        tax = exact_percent(subtotal_cents, tax_percent)
        role: SuiteRole = "sin_dato"
        stored_total = None
        stored_tax: int | None = tax
        stored_percent: int | None = tax_percent
        missing = ("total_cents",)
    elif redact == "tax":
        if total_cents is None:
            raise ValueError(f"{doc_id}: la redacción del impuesto exige total visible")
        role = "sin_dato"
        stored_total = total_cents
        stored_tax = None
        stored_percent = None
        missing = ("tax_cents",)
    elif redact is None:
        tax = exact_percent(subtotal_cents, tax_percent)
        role = "mobile_photo" if mobile else "factura"
        stored_total = subtotal_cents + tax
        stored_tax = tax
        stored_percent = tax_percent
        missing = ()
    else:
        raise ValueError(f"redacción desconocida: {redact}")
    rotation = contrast = None
    amplitude = 0
    if mobile:
        rotation, contrast, amplitude = mobile
    return SynthDocument(
        doc_id=doc_id,
        locale=locale,
        suite_role=role,
        document_type="factura",
        supplier_or_issuer=supplier,
        issue_date=issue_date,
        document_number=document_number,
        fiscal_id=_fiscal(doc_id),
        subtotal_cents=subtotal_cents,
        tax_cents=stored_tax,
        total_cents=stored_total,
        missing_fields=missing,
        service_label=service_label,
        tax_percent=stored_percent,
        rotation_deg=rotation,
        contrast=contrast,
        noise_amplitude=amplitude,
    )


def _payslip(
    doc_id: str,
    locale: Locale,
    employer: str,
    period: str,
    issue_date: str,
    gross_cents: int,
    irpf_cents: int,
    social_cents: int,
) -> SynthDocument:
    tax = irpf_cents + social_cents
    net = gross_cents - tax
    return SynthDocument(
        doc_id=doc_id,
        locale=locale,
        suite_role="nomina",
        document_type="nomina",
        supplier_or_issuer=employer,
        issue_date=issue_date,
        document_number=f"NOM-{doc_id}",
        fiscal_id=_fiscal(doc_id),
        subtotal_cents=gross_cents,
        tax_cents=tax,
        total_cents=net,
        missing_fields=(),
        service_label="Nómina sintética",
        period=period,
        irpf_cents=irpf_cents,
        social_cents=social_cents,
    )


def _statement(
    doc_id: str,
    locale: Locale,
    bank: str,
    issue_date: str,
    opening_cents: int,
    transactions: tuple[Transaction, ...],
) -> SynthDocument:
    closing = opening_cents
    for txn in transactions:
        closing += txn.amount_cents
    return SynthDocument(
        doc_id=doc_id,
        locale=locale,
        suite_role="extracto",
        document_type="extracto",
        supplier_or_issuer=bank,
        issue_date=issue_date,
        document_number=f"EXT-{doc_id}",
        fiscal_id=_fiscal(doc_id),
        subtotal_cents=opening_cents,
        tax_cents=None,
        total_cents=closing,
        missing_fields=("tax_cents",),
        service_label="Extracto sintético",
        transactions=transactions,
    )


def build_catalog() -> tuple[SynthDocument, ...]:
    mobile_ccw = (-2.5, 0.92, 8)
    mobile_cw = (2.5, 0.92, 8)
    documents = (
        _invoice(
            "SYNTH-ES-001", "es", "Energía Sintética Norte S.L.",
            "Suministro eléctrico ficticio enero 2026",
            125_000, "2026-01-15", "FS-2026-001", 21,
        ),
        _invoice(
            "SYNTH-ES-002", "es", "Fibra Ficticia Atlántico S.L.",
            "Fibra ficticia febrero 2026",
            49_900, "2026-02-02", "FS-2026-014", 21,
        ),
        _invoice(
            "SYNTH-ES-003", "es", "Servicios Imaginarios Kort S.L.",
            "Servicios profesionales ficticios de autónomo",
            246_870, "2026-02-20", "FS-2026-088", 10,
        ),
        _invoice(
            "SYNTH-FR-001", "fr", "Énergie Synthétique Loire SAS",
            "Fourniture électrique fictive mars 2026",
            84_200, "2026-03-01", "FS-2026-101", 21,
        ),
        _invoice(
            "SYNTH-FR-002", "fr", "Fibre Imaginaire Ouest SAS",
            "Fibre fictive mars 2026",
            13_540, "2026-03-11", "FS-2026-118", 10,
        ),
        _invoice(
            "SYNTH-FR-003", "fr", "Atelier Fictif des Services SAS",
            "Prestations fictives mars 2026",
            150_050, "2026-03-28", "FS-2026-140", 6,
        ),
        _invoice(
            "SYNTH-NL-001", "nl", "Synthetische Energie Randstad B.V.",
            "Fictieve stroomlevering april 2026",
            210_000, "2026-04-04", "FS-2026-201", 21,
        ),
        _invoice(
            "SYNTH-NL-002", "nl", "Fictieve Glasvezel Noord B.V.",
            "Fictieve glasvezel april 2026",
            75_500, "2026-04-18", "FS-2026-214", 6,
        ),
        _payslip(
            "SYNTH-ES-004", "es", "Taller Sintético Kort S.L.",
            "2026-03", "2026-03-31", 210_000, 31_500, 13_335,
        ),
        _payslip(
            "SYNTH-ES-005", "es", "Consultoría Ficticia del Sur S.L.",
            "2026-04", "2026-04-30", 180_050, 27_000, 11_430,
        ),
        _payslip(
            "SYNTH-FR-004", "fr", "Atelier Fictif Loire SAS",
            "2026-03", "2026-03-31", 245_000, 19_600, 36_750,
        ),
        _payslip(
            "SYNTH-FR-005", "fr", "Studio Imaginaire Bordeaux SAS",
            "2026-04", "2026-04-30", 198_000, 15_840, 29_700,
        ),
        _payslip(
            "SYNTH-NL-003", "nl", "Werkplaats Fictief Kort B.V.",
            "2026-03", "2026-03-31", 320_000, 96_000, 48_000,
        ),
        _payslip(
            "SYNTH-NL-004", "nl", "Kantoor Synthetisch Amsterdam B.V.",
            "2026-04", "2026-04-30", 275_500, 55_100, 41_325,
        ),
        _statement(
            "SYNTH-ES-006", "es", "Banco Sintético del Norte", "2026-05-12", 150_000,
            (
                Transaction("2026-05-02", "Nómina ficticia Taller Sintético Kort", 165_165),
                Transaction("2026-05-03", "Recibo ficticio Energía Sintética Norte", -151_250),
                Transaction("2026-05-08", "Transferencia ficticia alquiler sintético", -90_000),
                Transaction("2026-05-12", "Ingreso sintético SYNTH-ES-006", 25_000),
            ),
        ),
        _statement(
            "SYNTH-ES-007", "es", "Banco Imaginario de la Costa", "2026-05-20", 80_250,
            (
                Transaction("2026-05-04", "Ingreso ficticio SYNTH-ES-007", 40_000),
                Transaction("2026-05-09", "Cargo sintético comercio ficticio", -12_345),
                Transaction("2026-05-15", "Recibo ficticio comunidad", -5_000),
                Transaction("2026-05-20", "Abono sintético SYNTH", 2_500),
            ),
        ),
        _statement(
            "SYNTH-FR-006", "fr", "Banque Fictive de la Loire", "2026-05-18", 220_000,
            (
                Transaction("2026-05-02", "Salaire fictif Atelier Fictif Loire", 188_650),
                Transaction("2026-05-06", "Prélèvement fictif Énergie Synthétique", -101_882),
                Transaction("2026-05-11", "Virement fictif loyer synthétique", -15_000),
                Transaction("2026-05-18", "Frais synthétiques SYNTH-FR-006", -4_321),
            ),
        ),
        _statement(
            "SYNTH-FR-007", "fr", "Banque Imaginaire des Dunes", "2026-05-21", 64_000,
            (
                Transaction("2026-05-03", "Virement fictif entrant", 12_000),
                Transaction("2026-05-07", "Paiement synthétique", -890),
                Transaction("2026-05-14", "Remboursement fictif SYNTH", 4_500),
                Transaction("2026-05-21", "Prélèvement fictif", -22_000),
            ),
        ),
        _statement(
            "SYNTH-NL-005", "nl", "Synthetische Bank Randstad", "2026-05-19", 310_000,
            (
                Transaction("2026-05-02", "Fictief salaris Werkplaats Fictief", 176_000),
                Transaction("2026-05-05", "Fictieve incasso Synthetische Energie", -254_100),
                Transaction("2026-05-10", "Synthetische bijschrijving", 10_000),
                Transaction("2026-05-19", "Fictieve kosten SYNTH-NL-005", -3_333),
            ),
        ),
        _statement(
            "SYNTH-NL-006", "nl", "Fictieve Kas Noord", "2026-05-22", 45_000,
            (
                Transaction("2026-05-01", "Fictieve afschrijving", -1_250),
                Transaction("2026-05-08", "Synthetische storting", 8_000),
                Transaction("2026-05-16", "Fictieve kosten", -999),
                Transaction("2026-05-22", "Fictieve bijschrijving SYNTH", 15_000),
            ),
        ),
        _invoice(
            "SYNTH-ES-008", "es", "Energía Sintética Norte S.L.",
            "Suministro eléctrico ficticio con total redactado",
            98_000, "2026-05-06", "FS-2026-308", 21,
            redact="total",
        ),
        _invoice(
            "SYNTH-FR-008", "fr", "Fibre Imaginaire Ouest SAS",
            "Fibre fictive avec TVA masquée",
            64_000, "2026-05-12", "FS-2026-319", 10,
            redact="tax",
            total_cents=70_400,
        ),
        _invoice(
            "SYNTH-ES-009", "es", "Servicios Imaginarios Kort S.L.",
            "Suministro eléctrico ficticio fotografiado",
            76_000, "2026-06-02", "FS-2026-401", 21,
            mobile=mobile_ccw,
        ),
        _invoice(
            "SYNTH-FR-009", "fr", "Énergie Synthétique Loire SAS",
            "Fourniture électrique fictive photographiée",
            33_330, "2026-06-09", "FS-2026-418", 10,
            mobile=mobile_cw,
        ),
    )
    validate_catalog(documents)
    return documents


_FICTION_MARKERS = (
    "sintét",
    "sintet",
    "fict",
    "imag",
    "synth",
    "fictief",
    "synthet",
)
_REAL_BRANDS = (
    "iberdrola",
    "endesa",
    "naturgy",
    "orange",
    "vodafone",
    "edf",
    "engie",
    "ing ",
    "bbva",
    "santander",
    "caixabank",
    "bnp",
    "revolut",
)


def validate_catalog(documents: tuple[SynthDocument, ...]) -> None:
    if len(documents) != SUITE_SIZE:
        raise ValueError(f"el catálogo debe tener {SUITE_SIZE} documentos")
    ids: set[str] = set()
    role_counts = {role: 0 for role in SUITE_ROLES}
    locale_counts = {locale: 0 for locale in LOCALES}
    for doc in documents:
        if doc.doc_id in ids:
            raise ValueError(f"id repetido: {doc.doc_id}")
        ids.add(doc.doc_id)
        if not doc.doc_id.startswith("SYNTH-"):
            raise ValueError(doc.doc_id)
        if doc.locale not in LOCALES:
            raise ValueError(doc.locale)
        if doc.document_type not in DOCUMENT_TYPES:
            raise ValueError(doc.document_type)
        if doc.suite_role not in SUITE_ROLES:
            raise ValueError(doc.suite_role)
        role_counts[doc.suite_role] += 1
        locale_counts[doc.locale] += 1
        _validate_amounts(doc)
        _validate_identity(doc)
        _validate_mobile(doc)
    expected_roles = {
        "factura": 8,
        "nomina": 6,
        "extracto": 6,
        "sin_dato": 2,
        "mobile_photo": 2,
    }
    if role_counts != expected_roles:
        raise ValueError(f"reparto de papeles inesperado: {role_counts}")
    if any(count == 0 for count in locale_counts.values()):
        raise ValueError(f"faltan idiomas: {locale_counts}")


def _validate_amounts(doc: SynthDocument) -> None:
    present = {
        name: getattr(doc, name)
        for name in ("subtotal_cents", "tax_cents", "total_cents")
    }
    missing = set(doc.missing_fields)
    for name, value in present.items():
        if value is None:
            if name not in missing:
                raise ValueError(f"{doc.doc_id}: {name} es null y no está en missing_fields")
        else:
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError(f"{doc.doc_id}: {name} no es int")
            if name in missing:
                raise ValueError(f"{doc.doc_id}: {name} está presente y marcado ausente")
    if doc.document_type == "factura" and doc.tax_percent is not None:
        if doc.subtotal_cents is None or doc.tax_cents is None:
            raise ValueError(f"{doc.doc_id}: IVA sin base")
        if doc.tax_cents != exact_percent(doc.subtotal_cents, doc.tax_percent):
            raise ValueError(f"{doc.doc_id}: IVA no cuadra")
        if doc.total_cents is not None and doc.total_cents != doc.subtotal_cents + doc.tax_cents:
            raise ValueError(f"{doc.doc_id}: el total no es base + IVA")
    if doc.document_type == "factura" and "tax_cents" in missing:
        if doc.tax_percent is not None or doc.tax_cents is not None:
            raise ValueError(f"{doc.doc_id}: el IVA redactado sigue visible en los metadatos")
        if doc.subtotal_cents is None or doc.total_cents is None:
            raise ValueError(f"{doc.doc_id}: la factura sin IVA debe conservar base y total")
        if doc.total_cents <= doc.subtotal_cents:
            raise ValueError(f"{doc.doc_id}: el total redactado no deja impuesto positivo")
    if doc.document_type == "nomina":
        if doc.irpf_cents is None or doc.social_cents is None:
            raise ValueError(f"{doc.doc_id}: nómina sin desglose")
        if doc.tax_cents != doc.irpf_cents + doc.social_cents:
            raise ValueError(f"{doc.doc_id}: retenciones no cuadran")
        if doc.subtotal_cents is None or doc.total_cents is None:
            raise ValueError(doc.doc_id)
        if doc.total_cents != doc.subtotal_cents - doc.tax_cents:
            raise ValueError(f"{doc.doc_id}: el neto no cuadra")
    if doc.document_type == "extracto":
        if doc.missing_fields != ("tax_cents",) or doc.tax_cents is not None:
            raise ValueError(f"{doc.doc_id}: el extracto debe dejar el impuesto ausente")
        if len(doc.transactions) != 4:
            raise ValueError(f"{doc.doc_id}: se esperaban 4 movimientos")
        if doc.subtotal_cents is None or doc.total_cents is None:
            raise ValueError(doc.doc_id)
        signed = [txn.amount_cents for txn in doc.transactions]
        if not any(amount > 0 for amount in signed) or not any(amount < 0 for amount in signed):
            raise ValueError(f"{doc.doc_id}: faltan importes de ambos signos")
        if doc.total_cents != doc.subtotal_cents + sum(signed):
            raise ValueError(f"{doc.doc_id}: el saldo final no cuadra")


def _validate_identity(doc: SynthDocument) -> None:
    folded = doc.supplier_or_issuer.casefold()
    if not any(marker in folded for marker in _FICTION_MARKERS):
        raise ValueError(f"{doc.doc_id}: el emisor no parece ficticio")
    if any(brand in folded for brand in _REAL_BRANDS):
        raise ValueError(f"{doc.doc_id}: el emisor parece una marca real")
    if not doc.fiscal_id.startswith("ID-FISCAL-SINTETICO-"):
        raise ValueError(doc.fiscal_id)


def _validate_mobile(doc: SynthDocument) -> None:
    if doc.suite_role == "mobile_photo":
        if doc.rotation_deg not in (-2.5, 2.5):
            raise ValueError(f"{doc.doc_id}: rotación fuera de ±2.5°")
        if doc.contrast != 0.92 or doc.noise_amplitude != 8:
            raise ValueError(f"{doc.doc_id}: la simulación móvil no es la pactada")
        return
    if doc.rotation_deg is not None or doc.contrast is not None or doc.noise_amplitude:
        raise ValueError(f"{doc.doc_id}: solo las fotos móviles llevan efecto")
