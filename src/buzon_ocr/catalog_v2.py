"""Catálogo v2: los 24 casos base y 36 documentos sintéticos endurecidos."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from buzon_ocr.catalog import SynthDocument, Transaction, build_catalog
from buzon_ocr.constants import (
    BELGIAN_STRUCTURED_COMM_EXAMPLE,
    DOCUMENT_TYPES_V2,
    LOCALES_V2,
    SUITE_ROLES_V2,
    SUITE_SIZE_V2,
)
from buzon_ocr.money import exact_percent

LocaleV2 = Literal["es", "be", "fr", "nl"]
DocTypeV2 = Literal["factura", "nomina", "extracto", "ticket"]
SuiteRoleV2 = Literal[
    "factura",
    "nomina",
    "extracto",
    "sin_dato",
    "mobile_photo",
    "ticket",
    "hard_photo",
]
Layout = Literal["standard", "thermal", "multiposition"]
Visual = Literal["clean", "rotation", "shadow", "faint", "low_contrast", "mobile"]
TicketKind = Literal["supermercado", "combustible", "farmacia"]
Origin = Literal["v1_base", "v2_hard"]
Redaction = Literal["total", "tax", "subtotal"]


@dataclass(frozen=True)
class V2Document:
    doc_id: str
    locale: LocaleV2
    suite_role: SuiteRoleV2
    document_type: DocTypeV2
    supplier_or_issuer: str
    issue_date: str
    document_number: str
    fiscal_id: str
    subtotal_cents: int | None
    tax_cents: int | None
    total_cents: int | None
    missing_fields: tuple[str, ...]
    service_label: str
    origin: Origin
    layout: Layout = "standard"
    visual: Visual = "clean"
    period: str | None = None
    tax_percent: int | None = None
    irpf_cents: int | None = None
    social_cents: int | None = None
    transactions: tuple[Transaction, ...] = ()
    rotation_deg: float | None = None
    contrast: float | None = None
    noise_amplitude: int = 0
    structured_communication: str | None = None
    ticket_kind: TicketKind | None = None
    v1_index: int | None = None


def _fiscal(doc_id: str) -> str:
    return f"ID-FISCAL-SINTETICO-{doc_id}"


def _from_v1(doc: SynthDocument, index: int) -> V2Document:
    visual: Visual = "mobile" if doc.suite_role == "mobile_photo" else "clean"
    return V2Document(
        doc_id=doc.doc_id,
        locale=doc.locale,
        suite_role=doc.suite_role,
        document_type=doc.document_type,
        supplier_or_issuer=doc.supplier_or_issuer,
        issue_date=doc.issue_date,
        document_number=doc.document_number,
        fiscal_id=doc.fiscal_id,
        subtotal_cents=doc.subtotal_cents,
        tax_cents=doc.tax_cents,
        total_cents=doc.total_cents,
        missing_fields=doc.missing_fields,
        service_label=doc.service_label,
        origin="v1_base",
        visual=visual,
        period=doc.period,
        tax_percent=doc.tax_percent,
        irpf_cents=doc.irpf_cents,
        social_cents=doc.social_cents,
        transactions=doc.transactions,
        rotation_deg=doc.rotation_deg,
        contrast=doc.contrast,
        noise_amplitude=doc.noise_amplitude,
        v1_index=index,
    )


def _invoice(
    doc_id: str,
    locale: LocaleV2,
    supplier: str,
    service_label: str,
    subtotal_cents: int,
    issue_date: str,
    document_number: str,
    tax_percent: int,
    *,
    suite_role: SuiteRoleV2 = "factura",
    layout: Layout = "standard",
    visual: Visual = "clean",
    rotation_deg: float | None = None,
    contrast: float | None = None,
    noise_amplitude: int = 0,
    structured_communication: str | None = None,
    redact: Redaction | None = None,
    total_cents: int | None = None,
    document_type: DocTypeV2 = "factura",
    ticket_kind: TicketKind | None = None,
) -> V2Document:
    if redact == "total":
        tax = exact_percent(subtotal_cents, tax_percent)
        stored_total = None
        stored_tax: int | None = tax
        stored_percent: int | None = tax_percent
        missing = ("total_cents",)
        role: SuiteRoleV2 = "sin_dato"
    elif redact == "tax":
        if total_cents is None:
            raise ValueError(f"{doc_id}: la redacción del impuesto exige total visible")
        stored_total = total_cents
        stored_tax = None
        stored_percent = None
        missing = ("tax_cents",)
        role = "sin_dato"
    elif redact == "subtotal":
        if total_cents is None:
            raise ValueError(f"{doc_id}: la redacción de la base exige total visible")
        tax = total_cents - subtotal_cents
        stored_total = total_cents
        stored_tax = tax
        stored_percent = tax_percent
        missing = ("subtotal_cents",)
        role = "sin_dato"
        subtotal_cents_stored: int | None = None
        return V2Document(
            doc_id=doc_id,
            locale=locale,
            suite_role=role,
            document_type=document_type,
            supplier_or_issuer=supplier,
            issue_date=issue_date,
            document_number=document_number,
            fiscal_id=_fiscal(doc_id),
            subtotal_cents=subtotal_cents_stored,
            tax_cents=stored_tax,
            total_cents=stored_total,
            missing_fields=missing,
            service_label=service_label,
            origin="v2_hard",
            layout=layout,
            visual=visual,
            tax_percent=stored_percent,
            rotation_deg=rotation_deg,
            contrast=contrast,
            noise_amplitude=noise_amplitude,
            structured_communication=structured_communication,
            ticket_kind=ticket_kind,
        )
    elif redact is None:
        tax = exact_percent(subtotal_cents, tax_percent)
        stored_total = subtotal_cents + tax
        stored_tax = tax
        stored_percent = tax_percent
        missing = ()
        role = suite_role
    else:
        raise ValueError(f"redacción desconocida: {redact}")
    return V2Document(
        doc_id=doc_id,
        locale=locale,
        suite_role=role,
        document_type=document_type,
        supplier_or_issuer=supplier,
        issue_date=issue_date,
        document_number=document_number,
        fiscal_id=_fiscal(doc_id),
        subtotal_cents=subtotal_cents,
        tax_cents=stored_tax,
        total_cents=stored_total,
        missing_fields=missing,
        service_label=service_label,
        origin="v2_hard",
        layout=layout,
        visual=visual,
        tax_percent=stored_percent,
        rotation_deg=rotation_deg,
        contrast=contrast,
        noise_amplitude=noise_amplitude,
        structured_communication=structured_communication,
        ticket_kind=ticket_kind,
    )


def _ticket(
    doc_id: str,
    locale: LocaleV2,
    supplier: str,
    kind: TicketKind,
    service_label: str,
    subtotal_cents: int,
    issue_date: str,
    tax_percent: int,
    *,
    visual: Visual = "clean",
    rotation_deg: float | None = None,
    contrast: float | None = None,
    suite_role: SuiteRoleV2 = "ticket",
    redact: Redaction | None = None,
    total_cents: int | None = None,
) -> V2Document:
    return _invoice(
        doc_id,
        locale,
        supplier,
        service_label,
        subtotal_cents,
        issue_date,
        f"TCK-{doc_id}",
        tax_percent,
        suite_role=suite_role,
        layout="thermal",
        visual=visual,
        rotation_deg=rotation_deg,
        contrast=contrast,
        document_type="ticket",
        ticket_kind=kind,
        redact=redact,
        total_cents=total_cents,
    )


def _payslip(
    doc_id: str,
    locale: LocaleV2,
    employer: str,
    period: str,
    issue_date: str,
    gross_cents: int,
    irpf_cents: int,
    social_cents: int,
) -> V2Document:
    tax = irpf_cents + social_cents
    net = gross_cents - tax
    return V2Document(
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
        origin="v2_hard",
        period=period,
        irpf_cents=irpf_cents,
        social_cents=social_cents,
    )


def _statement(
    doc_id: str,
    locale: LocaleV2,
    bank: str,
    issue_date: str,
    opening_cents: int,
    transactions: tuple[Transaction, ...],
    *,
    redact_closing: bool = False,
) -> V2Document:
    closing = opening_cents
    for txn in transactions:
        closing += txn.amount_cents
    missing: tuple[str, ...]
    stored_closing: int | None
    role: SuiteRoleV2
    if redact_closing:
        missing = ("tax_cents", "total_cents")
        stored_closing = None
        role = "sin_dato"
    else:
        missing = ("tax_cents",)
        stored_closing = closing
        role = "extracto"
    return V2Document(
        doc_id=doc_id,
        locale=locale,
        suite_role=role,
        document_type="extracto",
        supplier_or_issuer=bank,
        issue_date=issue_date,
        document_number=f"EXT-{doc_id}",
        fiscal_id=_fiscal(doc_id),
        subtotal_cents=opening_cents,
        tax_cents=None,
        total_cents=stored_closing,
        missing_fields=missing,
        service_label="Extracto sintético",
        origin="v2_hard",
        transactions=transactions,
    )


def build_hard_cases() -> tuple[V2Document, ...]:
    return (
        _ticket(
            "SYNTH-V2-ES-T01", "es", "Supermercado Sintético Norte S.L.",
            "supermercado", "Cesta ficticia de supermercado",
            2_500, "2026-06-11", 10,
        ),
        _ticket(
            "SYNTH-V2-BE-T01", "be", "Supermarkt Fictief Brussel BV",
            "supermercado", "Fictieve boodschappen",
            3_200, "2026-06-12", 6,
        ),
        _ticket(
            "SYNTH-V2-FR-T01", "fr", "Supermarché Imaginaire Loire SAS",
            "supermercado", "Courses fictives",
            1_850, "2026-06-12", 10,
        ),
        _ticket(
            "SYNTH-V2-NL-T01", "nl", "Fictieve Supermarkt Randstad B.V.",
            "supermercado", "Fictieve boodschappenlijst",
            4_100, "2026-06-13", 6,
        ),
        _ticket(
            "SYNTH-V2-ES-T02", "es", "Estación Sintética del Puerto S.L.",
            "combustible", "Repostaje ficticio 95",
            5_000, "2026-06-14", 21,
        ),
        _ticket(
            "SYNTH-V2-BE-T02", "be", "Station Fictive Bruxelles SA",
            "combustible", "Plein fictif diesel",
            6_200, "2026-06-14", 21,
        ),
        _ticket(
            "SYNTH-V2-ES-T03", "es", "Farmacia Imaginaria Kort S.L.",
            "farmacia", "Parafarmacia ficticia",
            1_250, "2026-06-15", 4,
        ),
        _ticket(
            "SYNTH-V2-BE-T03", "be", "Pharmacie Synthétique Namur SA",
            "farmacia", "Parapharmacie fictive",
            1_000, "2026-06-15", 6,
        ),
        _invoice(
            "SYNTH-V2-ES-V01", "es", "Energía Sintética Norte S.L.",
            "Factura ficticia con rotación ligera",
            40_000, "2026-06-16", "FS-2026-501", 21,
            suite_role="hard_photo", visual="rotation", rotation_deg=3.0, contrast=0.95, noise_amplitude=6,
        ),
        _invoice(
            "SYNTH-V2-FR-V01", "fr", "Énergie Synthétique Loire SAS",
            "Facture fictive avec ombre et faible contraste",
            28_000, "2026-06-16", "FS-2026-502", 10,
            suite_role="hard_photo", visual="shadow", contrast=0.78,
        ),
        _invoice(
            "SYNTH-V2-NL-V01", "nl", "Synthetische Energie Randstad B.V.",
            "Fictieve factuur met vage thermische inkt",
            18_000, "2026-06-17", "FS-2026-503", 21,
            suite_role="hard_photo", visual="faint", contrast=0.70,
        ),
        _invoice(
            "SYNTH-V2-BE-V01", "be", "Energie Synthétique Bruxelles SA",
            "Facture fictive tournée et ombrée",
            22_000, "2026-06-17", "FS-2026-504", 21,
            suite_role="hard_photo", visual="rotation", rotation_deg=-3.5, contrast=0.88,
        ),
        _ticket(
            "SYNTH-V2-ES-V02", "es", "Supermercado Sintético Norte S.L.",
            "supermercado", "Ticket térmico ficticio con tinta tenue",
            1_600, "2026-06-18", 10,
            visual="faint", contrast=0.68, suite_role="hard_photo",
        ),
        _invoice(
            "SYNTH-V2-BE-V02", "be", "Atelier Fictif Anvers SA",
            "Facture fictive à faible contraste",
            12_500, "2026-06-18", "FS-2026-505", 6,
            suite_role="hard_photo", visual="low_contrast", contrast=0.72,
        ),
        _invoice(
            "SYNTH-V2-BE-C01", "be", "Services Fictifs Bruxelles SA",
            "Facture fictive avec communication structurée",
            75_000, "2026-06-19", "FS-2026-601", 21,
            structured_communication=BELGIAN_STRUCTURED_COMM_EXAMPLE,
        ),
        _invoice(
            "SYNTH-V2-BE-C02", "be", "Leverancier Fictief Gent BV",
            "Fictieve factuur met gestructureerde mededeling",
            48_000, "2026-06-19", "FS-2026-602", 21,
            structured_communication="+++090/9337/55493+++",
        ),
        _invoice(
            "SYNTH-V2-BE-C03", "be", "Cabinet Imaginaire Liège SA",
            "Facture fictive belge multiposition",
            33_000, "2026-06-20", "FS-2026-603", 21,
            layout="multiposition",
            structured_communication="+++111/2222/33391+++",
        ),
        _invoice(
            "SYNTH-V2-ES-M01", "es", "Servicios Imaginarios Kort S.L.",
            "Factura ficticia con importes a la derecha",
            90_000, "2026-06-20", "FS-2026-610", 21,
            layout="multiposition",
        ),
        _invoice(
            "SYNTH-V2-FR-M01", "fr", "Atelier Fictif des Services SAS",
            "Facture fictive avec totaux en pied de page",
            55_000, "2026-06-21", "FS-2026-611", 10,
            layout="multiposition",
        ),
        _invoice(
            "SYNTH-V2-NL-M01", "nl", "Kantoor Synthetisch Amsterdam B.V.",
            "Fictieve factuur met totalen bovenaan",
            61_000, "2026-06-21", "FS-2026-612", 21,
            layout="multiposition",
        ),
        _invoice(
            "SYNTH-V2-BE-M01", "be", "Bureau Synthétique Brugge BV",
            "Fictieve factuur met bedragen rechts",
            27_500, "2026-06-22", "FS-2026-613", 6,
            layout="multiposition",
        ),
        _payslip(
            "SYNTH-V2-ES-N01", "es", "Taller Sintético Kort S.L.",
            "2026-06", "2026-06-30", 195_000, 29_250, 12_383,
        ),
        _payslip(
            "SYNTH-V2-ES-N02", "es", "Consultoría Ficticia del Sur S.L.",
            "2026-07", "2026-07-31", 168_000, 25_200, 10_668,
        ),
        _payslip(
            "SYNTH-V2-BE-N01", "be", "Werkplaats Fictief Antwerpen BV",
            "2026-06", "2026-06-30", 280_000, 70_000, 36_400,
        ),
        _payslip(
            "SYNTH-V2-BE-N02", "be", "Atelier Imaginaire Charleroi SA",
            "2026-07", "2026-07-31", 232_000, 46_400, 30_160,
        ),
        _statement(
            "SYNTH-V2-ES-X01", "es", "Banco Sintético del Norte", "2026-07-12", 90_000,
            (
                Transaction("2026-07-02", "Nómina ficticia Taller Sintético Kort", 153_367),
                Transaction("2026-07-04", "Recibo ficticio Energía Sintética Norte", -48_400),
                Transaction("2026-07-08", "Transferencia ficticia alquiler sintético", -70_000),
                Transaction("2026-07-12", "Ingreso sintético SYNTH-V2-ES-X01", 12_000),
            ),
        ),
        _statement(
            "SYNTH-V2-BE-X01", "be", "Banque Fictive de Bruxelles", "2026-07-13", 125_000,
            (
                Transaction("2026-07-01", "Salaire fictif Atelier Imaginaire", 155_440),
                Transaction("2026-07-05", "Prélèvement fictif énergie", -27_000),
                Transaction("2026-07-09", "Virement fictif loyer synthétique", -80_000),
                Transaction("2026-07-13", "Frais synthétiques SYNTH-V2-BE-X01", -1_250),
            ),
        ),
        _statement(
            "SYNTH-V2-FR-X01", "fr", "Banque Fictive de la Loire", "2026-07-14", 70_000,
            (
                Transaction("2026-07-02", "Salaire fictif Atelier Fictif Loire", 188_650),
                Transaction("2026-07-06", "Prélèvement fictif fibre", -14_894),
                Transaction("2026-07-10", "Paiement synthétique", -3_200),
                Transaction("2026-07-14", "Remboursement fictif SYNTH", 2_000),
            ),
        ),
        _statement(
            "SYNTH-V2-NL-X01", "nl", "Synthetische Bank Randstad", "2026-07-15", 54_000,
            (
                Transaction("2026-07-01", "Fictief salaris Werkplaats Fictief", 176_000),
                Transaction("2026-07-07", "Fictieve incasso energie", -21_780),
                Transaction("2026-07-11", "Synthetische bijschrijving", 5_000),
                Transaction("2026-07-15", "Fictieve kosten SYNTH-V2-NL-X01", -890),
            ),
        ),
        _invoice(
            "SYNTH-V2-ES-S01", "es", "Energía Sintética Norte S.L.",
            "Suministro ficticio con total redactado",
            50_000, "2026-07-16", "FS-2026-701", 21,
            redact="total",
        ),
        _invoice(
            "SYNTH-V2-BE-S01", "be", "Energie Synthétique Bruxelles SA",
            "Facture fictive avec TVA masquée",
            40_000, "2026-07-16", "FS-2026-702", 21,
            redact="tax", total_cents=48_400,
        ),
        _invoice(
            "SYNTH-V2-FR-S01", "fr", "Fibre Imaginaire Ouest SAS",
            "Fibre fictive avec base masquée",
            20_000, "2026-07-17", "FS-2026-703", 10,
            redact="subtotal", total_cents=22_000,
        ),
        _ticket(
            "SYNTH-V2-NL-S01", "nl", "Fictieve Apotheek Noord B.V.",
            "farmacia", "Ticket ficticio con total redactado",
            2_000, "2026-07-17", 6,
            redact="total",
        ),
        _statement(
            "SYNTH-V2-ES-S02", "es", "Banco Imaginario de la Costa", "2026-07-18", 33_000,
            (
                Transaction("2026-07-03", "Ingreso ficticio SYNTH-V2-ES-S02", 10_000),
                Transaction("2026-07-08", "Cargo sintético comercio ficticio", -4_500),
                Transaction("2026-07-12", "Recibo ficticio comunidad", -2_000),
                Transaction("2026-07-18", "Abono sintético SYNTH", 1_500),
            ),
            redact_closing=True,
        ),
        _invoice(
            "SYNTH-V2-BE-S02", "be", "Services Fictifs Bruxelles SA",
            "Facture fictive avec total masqué",
            18_000, "2026-07-19", "FS-2026-704", 21,
            redact="total",
        ),
        _invoice(
            "SYNTH-V2-FR-S02", "fr", "Énergie Synthétique Loire SAS",
            "Facture fictive avec TVA masquée",
            30_000, "2026-07-19", "FS-2026-705", 10,
            redact="tax", total_cents=33_000,
        ),
    )


def build_catalog_v2() -> tuple[V2Document, ...]:
    base = tuple(_from_v1(doc, index) for index, doc in enumerate(build_catalog()))
    documents = base + build_hard_cases()
    validate_catalog_v2(documents)
    return documents


_FICTION_MARKERS = (
    "sintét",
    "sintet",
    "fict",
    "imag",
    "synth",
    "fictief",
    "synthet",
    "fictive",
    "imaginaire",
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
    "carrefour",
    "delhaize",
    "colruyt",
    "mercadona",
    "repsol",
)


def validate_catalog_v2(documents: tuple[V2Document, ...]) -> None:
    if len(documents) != SUITE_SIZE_V2:
        raise ValueError(f"el catálogo v2 debe tener {SUITE_SIZE_V2} documentos")
    v1_ids = tuple(doc.doc_id for doc in build_catalog())
    if tuple(doc.doc_id for doc in documents[:24]) != v1_ids:
        raise ValueError("los 24 primeros ids deben coincidir con el catálogo v1")
    ids: set[str] = set()
    locale_counts = {locale: 0 for locale in LOCALES_V2}
    origin_counts = {"v1_base": 0, "v2_hard": 0}
    for doc in documents:
        if doc.doc_id in ids:
            raise ValueError(f"id repetido: {doc.doc_id}")
        ids.add(doc.doc_id)
        if not doc.doc_id.startswith("SYNTH-"):
            raise ValueError(doc.doc_id)
        if doc.locale not in LOCALES_V2:
            raise ValueError(doc.locale)
        if doc.document_type not in DOCUMENT_TYPES_V2:
            raise ValueError(doc.document_type)
        if doc.suite_role not in SUITE_ROLES_V2:
            raise ValueError(doc.suite_role)
        locale_counts[doc.locale] += 1
        origin_counts[doc.origin] += 1
        _validate_amounts_v2(doc)
        _validate_identity_v2(doc)
    if origin_counts != {"v1_base": 24, "v2_hard": 36}:
        raise ValueError(f"reparto de origen inesperado: {origin_counts}")
    if any(count == 0 for count in locale_counts.values()):
        raise ValueError(f"faltan idiomas: {locale_counts}")
    comms = [doc.structured_communication for doc in documents if doc.structured_communication]
    if BELGIAN_STRUCTURED_COMM_EXAMPLE not in comms:
        raise ValueError("falta la comunicación estructurada belga de ejemplo")
    kinds = {doc.ticket_kind for doc in documents if doc.ticket_kind}
    if kinds != {"supermercado", "combustible", "farmacia"}:
        raise ValueError(f"faltan tickets térmicos: {kinds}")
    visuals = {doc.visual for doc in documents if doc.origin == "v2_hard"}
    if not {"rotation", "shadow", "faint", "low_contrast"} <= visuals:
        raise ValueError(f"faltan degradaciones visuales: {visuals}")


def _validate_amounts_v2(doc: V2Document) -> None:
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
    if doc.document_type in {"factura", "ticket"} and doc.tax_percent is not None:
        if "subtotal_cents" not in missing:
            if doc.subtotal_cents is None or doc.tax_cents is None:
                raise ValueError(f"{doc.doc_id}: IVA sin base")
            if doc.tax_cents != exact_percent(doc.subtotal_cents, doc.tax_percent):
                raise ValueError(f"{doc.doc_id}: IVA no cuadra")
            if doc.total_cents is not None and doc.total_cents != doc.subtotal_cents + doc.tax_cents:
                raise ValueError(f"{doc.doc_id}: el total no es base + IVA")
        elif doc.total_cents is None or doc.tax_cents is None:
            raise ValueError(f"{doc.doc_id}: la base redactada debe conservar IVA y total")
        elif doc.total_cents != doc.tax_cents + (doc.total_cents - doc.tax_cents):
            raise ValueError(doc.doc_id)
    if doc.document_type in {"factura", "ticket"} and "tax_cents" in missing:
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
        if doc.subtotal_cents is None or doc.total_cents is None or doc.tax_cents is None:
            raise ValueError(doc.doc_id)
        if doc.total_cents != doc.subtotal_cents - doc.tax_cents:
            raise ValueError(f"{doc.doc_id}: el neto no cuadra")
    if doc.document_type == "extracto":
        if doc.tax_cents is not None or "tax_cents" not in doc.missing_fields:
            raise ValueError(f"{doc.doc_id}: el extracto debe dejar el impuesto ausente")
        if len(doc.transactions) != 4:
            raise ValueError(f"{doc.doc_id}: se esperaban 4 movimientos")
        if doc.subtotal_cents is None:
            raise ValueError(doc.doc_id)
        signed = [txn.amount_cents for txn in doc.transactions]
        if not any(amount > 0 for amount in signed) or not any(amount < 0 for amount in signed):
            raise ValueError(f"{doc.doc_id}: faltan importes de ambos signos")
        closing = doc.subtotal_cents + sum(signed)
        if doc.total_cents is None:
            if "total_cents" not in doc.missing_fields:
                raise ValueError(f"{doc.doc_id}: el saldo final ausente no está marcado")
        elif doc.total_cents != closing:
            raise ValueError(f"{doc.doc_id}: el saldo final no cuadra")


def _validate_identity_v2(doc: V2Document) -> None:
    folded = doc.supplier_or_issuer.casefold()
    if not any(marker in folded for marker in _FICTION_MARKERS):
        raise ValueError(f"{doc.doc_id}: el emisor no parece ficticio")
    if any(brand in folded for brand in _REAL_BRANDS):
        raise ValueError(f"{doc.doc_id}: el emisor parece una marca real")
    if not doc.fiscal_id.startswith("ID-FISCAL-SINTETICO-"):
        raise ValueError(doc.fiscal_id)
