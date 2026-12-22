"""Línea de comandos: escribe los PNG sintéticos y su verdad en disco."""

from __future__ import annotations

import argparse
from pathlib import Path

from buzon_ocr.constants import DEFAULT_SEED
from buzon_ocr.generate import write_suite
from buzon_ocr.generate_v2 import write_suite_v2


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Genera el lote sintético del Buzón de Kort (PNG + ground_truth.json)."
    )
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument(
        "--suite",
        choices=("v1", "v2"),
        default="v1",
        help="v1 = 24 documentos; v2 = 60 documentos endurecidos.",
    )
    args = parser.parse_args(argv)
    if args.suite == "v2":
        manifest = write_suite_v2(args.out, seed=args.seed)
    else:
        manifest = write_suite(args.out, seed=args.seed)
    print(f"{manifest['document_count']} documentos sintéticos en {args.out}")
    return 0
