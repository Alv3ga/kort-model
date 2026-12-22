"""Línea de comandos: escribe los PNG sintéticos y su verdad en disco."""

from __future__ import annotations

import argparse
from pathlib import Path

from buzon_ocr.constants import DEFAULT_SEED
from buzon_ocr.generate import write_suite


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Genera el lote sintético del Buzón de Kort (PNG + ground_truth.json)."
    )
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    args = parser.parse_args(argv)
    manifest = write_suite(args.out, seed=args.seed)
    print(f"{manifest['document_count']} documentos sintéticos en {args.out}")
    return 0
