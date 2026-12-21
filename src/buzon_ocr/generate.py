"""Renderiza el catálogo sintético a PNG con Pillow. Misma semilla, mismos bytes."""

from __future__ import annotations

import functools
import io
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFont

from buzon_ocr.catalog import SynthDocument, build_catalog
from buzon_ocr.constants import DEFAULT_SEED, E08_P2_ATTEMPT_4, SCHEMA_SYNTH
from buzon_ocr.money import format_eur, format_signed_eur

PAGE_WIDTH = 840
PAGE_HEIGHT = 1180
MARGIN_X = 40
TEXT_MAX_WIDTH = PAGE_WIDTH - (MARGIN_X * 2)

_FONT_CANDIDATES = (
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"),
    Path("/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"),
)
_BOLD_CANDIDATES = (
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    Path("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"),
    Path("/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"),
)

CHROME_LINES = (
    "KORT · BUZÓN SINTÉTICO",
    "DOCUMENTO FICTICIO · NO ES UN DOCUMENTO REAL",
    "100 % sintético · marcador SYNTH · sin IBAN · sin NIF · sin personas reales",
)

_ABSENT = {"es": "[CAMPO AUSENTE]", "fr": "[CHAMP ABSENT]", "nl": "[VELD AFWEZIG]"}
_ID_LABEL = {"es": "Identificador", "fr": "Identifiant", "nl": "Identificatie"}
_NUMBER_LABEL = {"es": "Número", "fr": "Numéro", "nl": "Nummer"}
_CURRENCY_LABEL = {"es": "Moneda", "fr": "Devise", "nl": "Valuta"}
_TITLES = {
    ("factura", "es"): "FACTURA SINTÉTICA",
    ("factura", "fr"): "FACTURE SYNTHÉTIQUE",
    ("factura", "nl"): "SYNTHETISCHE FACTUUR",
    ("nomina", "es"): "NÓMINA SINTÉTICA",
    ("nomina", "fr"): "BULLETIN DE PAIE SYNTHÉTIQUE",
    ("nomina", "nl"): "SYNTHETISCHE LOONSTROOK",
    ("extracto", "es"): "EXTRACTO BANCARIO SINTÉTICO",
    ("extracto", "fr"): "RELEVÉ BANCAIRE SYNTHÉTIQUE",
    ("extracto", "nl"): "SYNTHETISCH BANKAFSCHRIFT",
}


def find_font(bold: bool) -> Path:
    candidates = _BOLD_CANDIDATES if bold else _FONT_CANDIDATES
    for path in candidates:
        if path.is_file():
            return path
    joined = ", ".join(str(path) for path in candidates)
    raise FileNotFoundError(
        "No hay una fuente TTF para renderizar documentos sintéticos. "
        f"Instala fonts-dejavu-core. Rutas probadas: {joined}"
    )


@functools.lru_cache(maxsize=8)
def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(find_font(bold)), size=size)


def mobile_noise_seed(seed: int, index: int) -> int:
    if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0:
        raise ValueError("la semilla debe ser un entero >= 0")
    if isinstance(index, bool) or not isinstance(index, int) or index < 0:
        raise ValueError("el índice debe ser un entero >= 0")
    return seed * 1009 + index * 17


def document_lines(doc: SynthDocument) -> list[str]:
    if doc.document_type == "factura":
        return _invoice_lines(doc)
    if doc.document_type == "nomina":
        return _payslip_lines(doc)
    if doc.document_type == "extracto":
        return _statement_lines(doc)
    raise ValueError(f"tipo de documento desconocido: {doc.document_type}")


def document_text(doc: SynthDocument) -> str:
    return "\n".join((*CHROME_LINES, *document_lines(doc)))


def ground_truth_document(doc: SynthDocument, png_name: str) -> dict:
    transactions = [
        {"date": txn.date, "label": txn.label, "amount_cents": txn.amount_cents}
        for txn in doc.transactions
    ]
    return {
        "id": doc.doc_id,
        "locale": doc.locale,
        "suite_role": doc.suite_role,
        "document_type": doc.document_type,
        "currency": "EUR",
        "issue_date": doc.issue_date,
        "supplier_or_issuer": doc.supplier_or_issuer,
        "document_number": doc.document_number,
        "fiscal_id": doc.fiscal_id,
        "subtotal_cents": doc.subtotal_cents,
        "tax_cents": doc.tax_cents,
        "total_cents": doc.total_cents,
        "tax_percent": doc.tax_percent,
        "irpf_cents": doc.irpf_cents,
        "social_cents": doc.social_cents,
        "period": doc.period,
        "missing_fields": list(doc.missing_fields),
        "mobile_photo": doc.suite_role == "mobile_photo",
        "rotation_deg": doc.rotation_deg,
        "transactions": transactions or None,
        "png": png_name,
        "synthetic_only": True,
    }


def render_png_bytes(doc: SynthDocument, *, seed: int, index: int) -> bytes:
    image = render_document(doc, seed=seed, index=index)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def render_document(doc: SynthDocument, *, seed: int, index: int) -> Image.Image:
    lines = _wrap_lines(document_lines(doc), load_font(20))
    image = Image.new("RGB", (PAGE_WIDTH, PAGE_HEIGHT), (252, 251, 247))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, PAGE_WIDTH, 78), fill=(18, 58, 92))
    draw.text((MARGIN_X, 16), CHROME_LINES[0], fill=(255, 255, 255), font=load_font(22, bold=True))
    draw.text((MARGIN_X, 48), CHROME_LINES[1], fill=(255, 220, 170), font=load_font(15))
    y = 100
    body = load_font(20)
    strong = load_font(22, bold=True)
    for line in lines:
        if line == "":
            y += 14
            continue
        absent = _absent_split(line)
        font = strong if _is_emphasis(line) else body
        if absent is None:
            draw.text((MARGIN_X, y), line, fill=(28, 32, 36), font=font)
        else:
            label, token = absent
            draw.text((MARGIN_X, y), label, fill=(28, 32, 36), font=font)
            label_width = int(font.getlength(label))
            bar_x = MARGIN_X + label_width + 8
            draw.rectangle((bar_x, y + 2, bar_x + 168, y + 24), fill=(20, 20, 20))
            draw.text((bar_x + 180, y), token, fill=(120, 40, 32), font=font)
        y += 34
        if y > PAGE_HEIGHT - 80:
            raise RuntimeError(f"{doc.doc_id} no cabe en la página sintética")
    draw.line((MARGIN_X, PAGE_HEIGHT - 64, PAGE_WIDTH - MARGIN_X, PAGE_HEIGHT - 64), fill=(196, 122, 44), width=2)
    draw.text((MARGIN_X, PAGE_HEIGHT - 48), CHROME_LINES[2], fill=(90, 98, 104), font=load_font(14))
    if doc.rotation_deg is not None:
        image = _apply_mobile(image, doc, seed=seed, index=index)
    return image


def write_suite(out_dir: Path | str, seed: int = DEFAULT_SEED) -> dict:
    if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0:
        raise ValueError("la semilla debe ser un entero >= 0")
    destination = Path(out_dir)
    destination.mkdir(parents=True, exist_ok=True)
    documents = build_catalog()
    manifest_docs = []
    for index, doc in enumerate(documents):
        png_name = f"{doc.doc_id}.png"
        (destination / png_name).write_bytes(render_png_bytes(doc, seed=seed, index=index))
        manifest_docs.append(ground_truth_document(doc, png_name))
    manifest = {
        "schema": SCHEMA_SYNTH,
        "seed": seed,
        "synthetic_only": True,
        "paid_api_invoked": False,
        "training_performed": False,
        "e08_p2_attempt_4": E08_P2_ATTEMPT_4,
        "document_count": len(manifest_docs),
        "documents": manifest_docs,
    }
    payload = json.dumps(manifest, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    (destination / "ground_truth.json").write_text(payload, encoding="utf-8")
    return manifest


def _invoice_lines(doc: SynthDocument) -> list[str]:
    absent = _ABSENT[doc.locale]
    tax_label = {"es": "IVA", "fr": "TVA", "nl": "btw"}[doc.locale]
    party = {"es": "Proveedor", "fr": "Fournisseur", "nl": "Leverancier"}[doc.locale]
    number = {"es": "Número de factura", "fr": "Numéro de facture", "nl": "Factuurnummer"}[doc.locale]
    issued = {"es": "Fecha de emisión", "fr": "Date d'émission", "nl": "Factuurdatum"}[doc.locale]
    concept = {"es": "Concepto", "fr": "Désignation", "nl": "Omschrijving"}[doc.locale]
    base = {"es": "Base imponible", "fr": "Base imposable", "nl": "Grondslag"}[doc.locale]
    total = {"es": "TOTAL", "fr": "TOTAL", "nl": "TOTAAL"}[doc.locale]
    fiscal = {
        "es": "Identificador fiscal sintético",
        "fr": "Identifiant fiscal synthétique",
        "nl": "Synthetisch fiscaal nummer",
    }[doc.locale]
    return [
        _TITLES[(doc.document_type, doc.locale)],
        "",
        f"{_ID_LABEL[doc.locale]}: {doc.doc_id}",
        f"{party}: {doc.supplier_or_issuer}",
        f"{fiscal}: {doc.fiscal_id}",
        f"{number}: {doc.document_number}",
        f"{issued}: {doc.issue_date}",
        f"{_CURRENCY_LABEL[doc.locale]}: EUR",
        "",
        f"{concept}: {doc.service_label}",
        _amount_line(base, doc.subtotal_cents, doc.locale, absent),
        _tax_line(tax_label, doc, absent),
        _amount_line(total, doc.total_cents, doc.locale, absent),
    ]


def _payslip_lines(doc: SynthDocument) -> list[str]:
    if doc.period is None or doc.irpf_cents is None or doc.social_cents is None:
        raise ValueError(f"{doc.doc_id} no es una nómina completa")
    labels = {
        "es": ("Empresa", "Periodo", "Fecha de pago", "Salario bruto", "Retención IRPF", "Seguridad Social (trabajador)", "Total retenciones", "Líquido a percibir"),
        "fr": ("Employeur", "Période", "Date de paiement", "Salaire brut", "Précompte", "Cotisations salariales", "Total des retenues", "Net à payer"),
        "nl": ("Werkgever", "Periode", "Betaaldatum", "Brutoloon", "Loonheffing", "Sociale premies werknemer", "Totaal inhoudingen", "Nettoloon"),
    }[doc.locale]
    party, period, paid, gross, irpf, social, withheld, net = labels
    fiscal = {
        "es": "Identificador fiscal sintético",
        "fr": "Identifiant fiscal synthétique",
        "nl": "Synthetisch fiscaal nummer",
    }[doc.locale]
    return [
        _TITLES[(doc.document_type, doc.locale)],
        "",
        f"{_ID_LABEL[doc.locale]}: {doc.doc_id}",
        f"{party}: {doc.supplier_or_issuer}",
        f"{fiscal}: {doc.fiscal_id}",
        f"{_NUMBER_LABEL[doc.locale]}: {doc.document_number}",
        f"{period}: {doc.period}",
        f"{paid}: {doc.issue_date}",
        f"{_CURRENCY_LABEL[doc.locale]}: EUR",
        "",
        _amount_line(gross, doc.subtotal_cents, doc.locale, _ABSENT[doc.locale]),
        _amount_line(irpf, doc.irpf_cents, doc.locale, _ABSENT[doc.locale]),
        _amount_line(social, doc.social_cents, doc.locale, _ABSENT[doc.locale]),
        _amount_line(withheld, doc.tax_cents, doc.locale, _ABSENT[doc.locale]),
        _amount_line(net, doc.total_cents, doc.locale, _ABSENT[doc.locale]),
    ]


def _statement_lines(doc: SynthDocument) -> list[str]:
    labels = {
        "es": ("Entidad", "Fecha del extracto", "Saldo inicial", "Movimientos", "Saldo final", "Este extracto no incluye IVA ni otro impuesto."),
        "fr": ("Établissement", "Date du relevé", "Solde initial", "Mouvements", "Solde final", "Ce relevé ne contient ni TVA ni autre taxe."),
        "nl": ("Instelling", "Afschriftdatum", "Beginsaldo", "Mutaties", "Eindsaldo", "Dit afschrift bevat geen btw en geen andere belasting."),
    }[doc.locale]
    bank, issued, opening, movements, closing, note = labels
    lines = [
        _TITLES[(doc.document_type, doc.locale)],
        "",
        f"{_ID_LABEL[doc.locale]}: {doc.doc_id}",
        f"{bank}: {doc.supplier_or_issuer}",
        f"{_NUMBER_LABEL[doc.locale]}: {doc.document_number}",
        f"{issued}: {doc.issue_date}",
        f"{_CURRENCY_LABEL[doc.locale]}: EUR",
        "",
        _amount_line(opening, doc.subtotal_cents, doc.locale, _ABSENT[doc.locale]),
        "",
        f"{movements}:",
    ]
    for txn in doc.transactions:
        lines.append(f"{txn.date}  {txn.label}  {format_signed_eur(txn.amount_cents, doc.locale)}")
    lines.extend([
        "",
        _amount_line(closing, doc.total_cents, doc.locale, _ABSENT[doc.locale]),
        "",
        note,
    ])
    return lines


def _amount_line(label: str, cents: int | None, locale: str, absent_token: str) -> str:
    if cents is None:
        return f"{label}: {absent_token}"
    return f"{label}: {format_eur(cents, locale)}"


def _tax_line(label: str, doc: SynthDocument, absent_token: str) -> str:
    if doc.tax_cents is None:
        return f"{label}: {absent_token}"
    if doc.tax_percent is None:
        raise ValueError(f"{doc.doc_id}: IVA visible sin porcentaje")
    return f"{label} {doc.tax_percent} %: {format_eur(doc.tax_cents, doc.locale)}"


def _absent_split(line: str) -> tuple[str, str] | None:
    for token in _ABSENT.values():
        if token in line:
            label, _, _ = line.partition(token)
            return label, token
    return None


def _is_emphasis(line: str) -> bool:
    head = line.split(":", 1)[0]
    return head in {
        "TOTAL", "TOTAAL", "Líquido a percibir", "Net à payer", "Nettoloon",
        "Saldo final", "Solde final", "Eindsaldo",
    }


def _wrap_lines(lines: list[str], font: ImageFont.FreeTypeFont) -> list[str]:
    wrapped: list[str] = []
    for line in lines:
        wrapped.extend(_wrap_line(line, font, TEXT_MAX_WIDTH))
    return wrapped


def _wrap_line(line: str, font: ImageFont.FreeTypeFont, max_width: int) -> list[str]:
    if line == "" or font.getlength(line) <= max_width:
        return [line]
    words = line.split(" ")
    rows: list[str] = []
    current = ""
    for word in words:
        candidate = word if current == "" else f"{current} {word}"
        if font.getlength(candidate) <= max_width:
            current = candidate
            continue
        if current:
            rows.append(current)
        current = word
    if current:
        rows.append(current)
    return rows


def _apply_mobile(image: Image.Image, doc: SynthDocument, *, seed: int, index: int) -> Image.Image:
    if doc.contrast is None or doc.rotation_deg is None:
        raise ValueError(doc.doc_id)
    contrasted = ImageEnhance.Contrast(image).enhance(doc.contrast)
    rng = random.Random(mobile_noise_seed(seed, index))
    noised = _add_grain(contrasted, rng, doc.noise_amplitude)
    return noised.rotate(
        doc.rotation_deg,
        resample=Image.Resampling.BICUBIC,
        expand=True,
        fillcolor=(232, 236, 230),
    )


def _add_grain(image: Image.Image, rng: random.Random, amplitude: int) -> Image.Image:
    if amplitude <= 0:
        return image
    raw = bytearray(image.tobytes())
    channels = len(image.getbands())
    for index in range(0, len(raw), channels):
        delta = rng.randint(-amplitude, amplitude)
        for offset in range(channels):
            value = raw[index + offset] + delta
            if value < 0:
                value = 0
            elif value > 255:
                value = 255
            raw[index + offset] = value
    out = image.copy()
    out.frombytes(bytes(raw))
    return out
