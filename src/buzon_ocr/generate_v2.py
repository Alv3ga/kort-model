"""Renderiza el lote v2: 24 PNG base y 36 casos endurecidos, semilla 42."""

from __future__ import annotations

import io
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

from buzon_ocr.catalog import build_catalog
from buzon_ocr.catalog_v2 import V2Document, build_catalog_v2
from buzon_ocr.constants import DEFAULT_SEED, E08_P2_ATTEMPT_4, SCHEMA_SYNTH_V2
from buzon_ocr.generate import (
    PAGE_HEIGHT,
    PAGE_WIDTH,
    document_lines,
    document_text,
    load_font,
    mobile_noise_seed,
    render_document,
)
from buzon_ocr.money import format_eur, format_signed_eur

THERMAL_WIDTH = 420
THERMAL_HEIGHT = 980
CHROME_LINES = (
    "KORT · BUZÓN SINTÉTICO",
    "DOCUMENTO FICTICIO · NO ES UN DOCUMENTO REAL",
    "100 % sintético · marcador SYNTH · sin IBAN · sin NIF · sin personas reales",
)
_ABSENT = {
    "es": "[CAMPO AUSENTE]",
    "be": "[CHAMP ABSENT]",
    "fr": "[CHAMP ABSENT]",
    "nl": "[VELD AFWEZIG]",
}


def document_text_v2(doc: V2Document) -> str:
    if doc.origin == "v1_base":
        v1 = next(item for item in build_catalog() if item.doc_id == doc.doc_id)
        return document_text(v1)
    return "\n".join((*CHROME_LINES, *document_lines_v2(doc)))


def document_lines_v2(doc: V2Document) -> list[str]:
    if doc.origin == "v1_base":
        v1 = next(item for item in build_catalog() if item.doc_id == doc.doc_id)
        return document_lines(v1)
    if doc.document_type == "ticket":
        return _ticket_lines(doc)
    if doc.document_type == "factura":
        return _invoice_lines(doc)
    if doc.document_type == "nomina":
        return _payslip_lines(doc)
    if doc.document_type == "extracto":
        return _statement_lines(doc)
    raise ValueError(f"tipo de documento desconocido: {doc.document_type}")


def ground_truth_document_v2(doc: V2Document, png_name: str) -> dict:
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
        "hard_photo": doc.suite_role == "hard_photo",
        "rotation_deg": doc.rotation_deg,
        "layout": doc.layout,
        "visual": doc.visual,
        "origin": doc.origin,
        "ticket_kind": doc.ticket_kind,
        "structured_communication": doc.structured_communication,
        "transactions": transactions or None,
        "png": png_name,
        "synthetic_only": True,
    }


def render_png_bytes_v2(doc: V2Document, *, seed: int, index: int) -> bytes:
    image = render_document_v2(doc, seed=seed, index=index)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def render_document_v2(doc: V2Document, *, seed: int, index: int) -> Image.Image:
    if doc.origin == "v1_base":
        v1 = next(item for item in build_catalog() if item.doc_id == doc.doc_id)
        v1_index = 0 if doc.v1_index is None else doc.v1_index
        return render_document(v1, seed=seed, index=v1_index)
    if doc.layout == "thermal":
        image = _render_thermal(doc)
    elif doc.layout == "multiposition":
        image = _render_multiposition(doc)
    else:
        image = _render_standard(doc)
    return _apply_visual(image, doc, seed=seed, index=index)


def write_suite_v2(out_dir: Path | str, seed: int = DEFAULT_SEED) -> dict:
    if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0:
        raise ValueError("la semilla debe ser un entero >= 0")
    destination = Path(out_dir)
    destination.mkdir(parents=True, exist_ok=True)
    documents = build_catalog_v2()
    manifest_docs = []
    for index, doc in enumerate(documents):
        png_name = f"{doc.doc_id}.png"
        (destination / png_name).write_bytes(render_png_bytes_v2(doc, seed=seed, index=index))
        manifest_docs.append(ground_truth_document_v2(doc, png_name))
    manifest = {
        "schema": SCHEMA_SYNTH_V2,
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


def _render_standard(doc: V2Document) -> Image.Image:
    image = Image.new("RGB", (PAGE_WIDTH, PAGE_HEIGHT), (252, 251, 247))
    draw = ImageDraw.Draw(image)
    _draw_chrome(draw, PAGE_WIDTH)
    y = 100
    body = load_font(20)
    strong = load_font(22, bold=True)
    for line in document_lines_v2(doc):
        if line == "":
            y += 14
            continue
        font = strong if _is_emphasis(line) else body
        _draw_line(draw, 40, y, line, font)
        y += 34
        if y > PAGE_HEIGHT - 80:
            raise RuntimeError(f"{doc.doc_id} no cabe en la página sintética")
    _draw_footer(draw, PAGE_WIDTH, PAGE_HEIGHT)
    return image


def _render_thermal(doc: V2Document) -> Image.Image:
    image = Image.new("RGB", (THERMAL_WIDTH, THERMAL_HEIGHT), (248, 246, 240))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, THERMAL_WIDTH, 64), fill=(40, 40, 40))
    draw.text((16, 10), "KORT · TICKET SYNTH", fill=(255, 255, 255), font=load_font(16, bold=True))
    draw.text((16, 34), "FICTICIO · NO REAL", fill=(255, 220, 170), font=load_font(13))
    y = 80
    body = load_font(16)
    for line in document_lines_v2(doc):
        if line == "":
            y += 10
            continue
        _draw_line(draw, 16, y, line, body, fill=(50, 50, 50))
        y += 26
        if y > THERMAL_HEIGHT - 50:
            raise RuntimeError(f"{doc.doc_id} no cabe en el ticket térmico")
    draw.text((16, THERMAL_HEIGHT - 32), "100 % sintético · SYNTH", fill=(90, 90, 90), font=load_font(12))
    return image


def _render_multiposition(doc: V2Document) -> Image.Image:
    image = Image.new("RGB", (PAGE_WIDTH, PAGE_HEIGHT), (252, 251, 247))
    draw = ImageDraw.Draw(image)
    _draw_chrome(draw, PAGE_WIDTH)
    lines = document_lines_v2(doc)
    body = load_font(20)
    strong = load_font(22, bold=True)
    y = 100
    amount_lines = []
    other_lines = []
    for line in lines:
        if _looks_amount_line(line):
            amount_lines.append(line)
        else:
            other_lines.append(line)
    for line in other_lines:
        if line == "":
            y += 12
            continue
        _draw_line(draw, 40, y, line, body)
        y += 32
        if y > PAGE_HEIGHT - 280:
            break
    box_top = PAGE_HEIGHT - 260
    draw.rectangle((PAGE_WIDTH - 360, box_top, PAGE_WIDTH - 40, PAGE_HEIGHT - 90), outline=(18, 58, 92), width=2)
    ay = box_top + 16
    for line in amount_lines:
        font = strong if _is_emphasis(line) else body
        _draw_line(draw, PAGE_WIDTH - 344, ay, line, font)
        ay += 32
    _draw_footer(draw, PAGE_WIDTH, PAGE_HEIGHT)
    return image


def _ticket_lines(doc: V2Document) -> list[str]:
    absent = _ABSENT[doc.locale]
    tax_label = {"es": "IVA", "be": "TVA/btw", "fr": "TVA", "nl": "btw"}[doc.locale]
    kind = {
        "supermercado": {"es": "Supermercado", "be": "Supermarkt", "fr": "Supermarché", "nl": "Supermarkt"},
        "combustible": {"es": "Combustible", "be": "Carburant", "fr": "Carburant", "nl": "Brandstof"},
        "farmacia": {"es": "Farmacia", "be": "Pharmacie", "fr": "Pharmacie", "nl": "Apotheek"},
    }[doc.ticket_kind or "supermercado"][doc.locale]
    return [
        f"TICKET SINTÉTICO · {kind}",
        f"ID: {doc.doc_id}",
        f"{doc.supplier_or_issuer}",
        f"{doc.fiscal_id}",
        f"Fecha: {doc.issue_date}",
        "Moneda: EUR",
        "",
        f"{doc.service_label}",
        _amount_line("Base", doc.subtotal_cents, doc.locale, absent),
        _tax_line(tax_label, doc, absent),
        _amount_line("TOTAL", doc.total_cents, doc.locale, absent),
    ]


def _invoice_lines(doc: V2Document) -> list[str]:
    absent = _ABSENT[doc.locale]
    tax_label = {"es": "IVA", "be": "TVA/btw", "fr": "TVA", "nl": "btw"}[doc.locale]
    title = {
        "es": "FACTURA SINTÉTICA",
        "be": "FACTURE SYNTHÉTIQUE / SYNTHETISCHE FACTUUR",
        "fr": "FACTURE SYNTHÉTIQUE",
        "nl": "SYNTHETISCHE FACTUUR",
    }[doc.locale]
    lines = [
        title,
        "",
        f"ID: {doc.doc_id}",
        f"Proveedor: {doc.supplier_or_issuer}",
        f"{doc.fiscal_id}",
        f"Número: {doc.document_number}",
        f"Fecha: {doc.issue_date}",
        "Moneda: EUR",
    ]
    if doc.structured_communication:
        lines.append(f"Comunicación estructurada: {doc.structured_communication}")
    lines.extend([
        "",
        f"Concepto: {doc.service_label}",
        _amount_line("Base imponible", doc.subtotal_cents, doc.locale, absent),
        _tax_line(tax_label, doc, absent),
        _amount_line("TOTAL", doc.total_cents, doc.locale, absent),
    ])
    return lines


def _payslip_lines(doc: V2Document) -> list[str]:
    if doc.period is None or doc.irpf_cents is None or doc.social_cents is None:
        raise ValueError(f"{doc.doc_id} no es una nómina completa")
    title = {
        "es": "NÓMINA SINTÉTICA",
        "be": "FICHE DE PAIE SYNTHÉTIQUE",
        "fr": "BULLETIN DE PAIE SYNTHÉTIQUE",
        "nl": "SYNTHETISCHE LOONSTROOK",
    }[doc.locale]
    absent = _ABSENT[doc.locale]
    return [
        title,
        "",
        f"ID: {doc.doc_id}",
        f"Empresa: {doc.supplier_or_issuer}",
        f"{doc.fiscal_id}",
        f"Periodo: {doc.period}",
        f"Fecha: {doc.issue_date}",
        "Moneda: EUR",
        "",
        _amount_line("Salario bruto", doc.subtotal_cents, doc.locale, absent),
        _amount_line("Retención", doc.irpf_cents, doc.locale, absent),
        _amount_line("Cotización", doc.social_cents, doc.locale, absent),
        _amount_line("Total retenciones", doc.tax_cents, doc.locale, absent),
        _amount_line("Líquido a percibir", doc.total_cents, doc.locale, absent),
    ]


def _statement_lines(doc: V2Document) -> list[str]:
    title = {
        "es": "EXTRACTO BANCARIO SINTÉTICO",
        "be": "RELEVÉ BANCAIRE SYNTHÉTIQUE",
        "fr": "RELEVÉ BANCAIRE SYNTHÉTIQUE",
        "nl": "SYNTHETISCH BANKAFSCHRIFT",
    }[doc.locale]
    absent = _ABSENT[doc.locale]
    lines = [
        title,
        "",
        f"ID: {doc.doc_id}",
        f"Entidad: {doc.supplier_or_issuer}",
        f"Fecha: {doc.issue_date}",
        "Moneda: EUR",
        "",
        _amount_line("Saldo inicial", doc.subtotal_cents, doc.locale, absent),
        "",
        "Movimientos:",
    ]
    for txn in doc.transactions:
        lines.append(f"{txn.date}  {txn.label}  {format_signed_eur(txn.amount_cents, doc.locale)}")
    lines.extend([
        "",
        _amount_line("Saldo final", doc.total_cents, doc.locale, absent),
        "",
        "Este extracto no incluye IVA ni otro impuesto.",
    ])
    return lines


def _amount_line(label: str, cents: int | None, locale: str, absent_token: str) -> str:
    if cents is None:
        return f"{label}: {absent_token}"
    return f"{label}: {format_eur(cents, locale)}"


def _tax_line(label: str, doc: V2Document, absent_token: str) -> str:
    if doc.tax_cents is None:
        return f"{label}: {absent_token}"
    if doc.tax_percent is None:
        raise ValueError(f"{doc.doc_id}: IVA visible sin porcentaje")
    return f"{label} {doc.tax_percent} %: {format_eur(doc.tax_cents, doc.locale)}"


def _draw_chrome(draw: ImageDraw.ImageDraw, width: int) -> None:
    draw.rectangle((0, 0, width, 78), fill=(18, 58, 92))
    draw.text((40, 16), CHROME_LINES[0], fill=(255, 255, 255), font=load_font(22, bold=True))
    draw.text((40, 48), CHROME_LINES[1], fill=(255, 220, 170), font=load_font(15))


def _draw_footer(draw: ImageDraw.ImageDraw, width: int, height: int) -> None:
    draw.line((40, height - 64, width - 40, height - 64), fill=(196, 122, 44), width=2)
    draw.text((40, height - 48), CHROME_LINES[2], fill=(90, 98, 104), font=load_font(14))


def _draw_line(
    draw: ImageDraw.ImageDraw,
    x: int,
    y: int,
    line: str,
    font,
    fill: tuple[int, int, int] = (28, 32, 36),
) -> None:
    token = None
    for absent in _ABSENT.values():
        if absent in line:
            token = absent
            break
    if token is None:
        draw.text((x, y), line, fill=fill, font=font)
        return
    label, _, _ = line.partition(token)
    draw.text((x, y), label, fill=fill, font=font)
    label_width = int(font.getlength(label))
    bar_x = x + label_width + 8
    draw.rectangle((bar_x, y + 2, bar_x + 140, y + 22), fill=(20, 20, 20))
    draw.text((bar_x + 148, y), token, fill=(120, 40, 32), font=font)


def _looks_amount_line(line: str) -> bool:
    heads = (
        "Base imponible",
        "IVA",
        "TVA",
        "btw",
        "TVA/btw",
        "TOTAL",
        "Base",
    )
    return line.split(":", 1)[0].startswith(heads) or any(line.startswith(head) for head in heads)


def _is_emphasis(line: str) -> bool:
    head = line.split(":", 1)[0]
    return head in {"TOTAL", "Líquido a percibir", "Saldo final"}


def _apply_visual(image: Image.Image, doc: V2Document, *, seed: int, index: int) -> Image.Image:
    visual = doc.visual
    if visual == "clean":
        return image
    if visual == "mobile":
        return image
    out = image
    if visual == "low_contrast" or visual == "faint" or visual == "shadow" or visual == "rotation":
        if doc.contrast is not None:
            out = ImageEnhance.Contrast(out).enhance(doc.contrast)
    if visual == "faint":
        out = ImageEnhance.Brightness(out).enhance(1.18)
        out = out.filter(ImageFilter.SMOOTH)
    if visual == "shadow":
        out = _apply_shadow(out)
    if visual == "rotation" and doc.rotation_deg is not None:
        rng = random.Random(mobile_noise_seed(seed, index))
        amplitude = doc.noise_amplitude if doc.noise_amplitude else 6
        out = _add_grain(out, rng, amplitude)
        out = out.rotate(
            doc.rotation_deg,
            resample=Image.Resampling.BICUBIC,
            expand=True,
            fillcolor=(232, 236, 230),
        )
    elif visual == "shadow" and doc.rotation_deg:
        out = out.rotate(
            doc.rotation_deg,
            resample=Image.Resampling.BICUBIC,
            expand=True,
            fillcolor=(232, 236, 230),
        )
    return out


def _apply_shadow(image: Image.Image) -> Image.Image:
    overlay = Image.new("RGB", image.size, (252, 251, 247))
    draw = ImageDraw.Draw(overlay)
    width, height = image.size
    for offset in range(0, width // 2, 8):
        shade = 40 + offset // 6
        draw.rectangle((offset, 0, offset + 8, height), fill=(shade, shade, shade))
    return Image.blend(image, overlay, 0.28)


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
