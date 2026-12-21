"""Buzón de Kort: documentos sintéticos y puntuación de OCR en céntimos enteros.

Los submódulos se importan de forma explícita (`buzon_ocr.generate`, `buzon_ocr.score`)
para que un chequeo del notebook no arrastre Pillow si no hace falta.
"""

from buzon_ocr.constants import SCHEMA_REPORT, SCHEMA_SYNTH

__all__ = ["SCHEMA_REPORT", "SCHEMA_SYNTH"]
