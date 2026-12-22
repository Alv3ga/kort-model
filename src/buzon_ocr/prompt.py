"""Prompt único de extracción. El notebook lo importa; no se duplica a mano."""

from __future__ import annotations

EXTRACTION_PROMPT = """Eres el extractor del Buzón de Kort. El documento es 100 % sintético.
Lee únicamente lo que está impreso. Responde solo con un objeto JSON, sin markdown y sin texto alrededor.

Regla de abstención: si un campo no está impreso, está tapado, ilegible o no aplica, escribe "SIN_DATO".
No calcules un campo ausente a partir de los demás. No completes una cifra tachada. Inventar un número es un error.

Los importes van en céntimos enteros: 1,00 € = 100. Conserva el signo solo dentro del valor entero.
No conviertas el formato europeo (1.234,56) en un decimal con punto.

Campos y significado:
- document_type: "factura", "nomina" o "extracto".
- currency: "EUR" si la moneda impresa es el euro; si no se lee, "SIN_DATO".
- issue_date: fecha impresa en formato YYYY-MM-DD, o "SIN_DATO".
- supplier_or_issuer: proveedor, empresa o entidad impresa, o "SIN_DATO".
- subtotal_cents: factura = base imponible; nómina = salario bruto; extracto = saldo inicial.
- tax_cents: factura = IVA/TVA/btw impreso; nómina = línea de total de retenciones (no una sola cotización); extracto = "SIN_DATO" porque no hay impuesto.
- total_cents: factura = total; nómina = neto; extracto = saldo final.
- missing_fields: lista con los nombres de los campos que hayas marcado "SIN_DATO".

Esquema:
{"document_type":"factura","currency":"EUR","issue_date":"YYYY-MM-DD","supplier_or_issuer":"...","subtotal_cents":0,"tax_cents":0,"total_cents":0,"missing_fields":[]}

Cuando un importe no esté, ese valor es "SIN_DATO" y su nombre entra en missing_fields. No uses 0 para decir que falta.
"""
