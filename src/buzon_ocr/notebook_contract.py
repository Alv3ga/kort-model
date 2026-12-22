"""Comprueba que el .ipynb es JSON válido y que cada celda de código es Python."""

from __future__ import annotations

import ast
import json
from pathlib import Path

from buzon_ocr.constants import SEALED_SPLIT_NAMES

REQUIRED_SNIPPETS = (
    "nvidia-smi",
    "feat/kort-buzon-ocr-benchmark-colab-gpu",
    "ollama",
    "qwen2.5vl:3b",
    "gemma3:4b",
    "granite3.2-vision:2b",
    "qwen2.5vl:7b",
    "MAX_DOCS_PER_MODEL",
    "MAX_MINUTES_PER_MODEL",
    "keep_alive",
    "SIN_DATO",
    "exact_amount_accuracy",
    "zero_hallucination_rate",
    "sin_dato_recall",
    "json_valid_rate",
    "mobile_photo_accuracy",
    "latency_ms",
    "vram_peak_mb",
    "kort_buzon_ocr_benchmark.json",
    "kort_buzon_ocr_benchmark.md",
    "files.download",
    "/tmp/kort_buzon_synth",
    "write_suite",
    "synthetic_only",
    "paid_api_invoked",
    "E08-P2",
    "NO-GO",
    "zstd",
    "pciutils",
    "capture_output=True",
    "/api/tags",
    "models_from_tags_payload",
    "pull_failure_detail",
    "registry_miss_detail",
)

FORBIDDEN_SNIPPETS = (
    *SEALED_SPLIT_NAMES,
    "api.openai.com",
    "api.anthropic.com",
    "import openai",
    "import anthropic",
)
REQUIRED_SNIPPETS_V2 = (
    "nvidia-smi",
    "feat/kort-buzon-ocr-benchmark-v2",
    "ollama",
    "gemma3:4b",
    "qwen2.5vl:3b",
    "MAX_DOCS_PER_MODEL",
    "MAX_MINUTES_PER_MODEL",
    "keep_alive",
    "SIN_DATO",
    "exact_amount_accuracy",
    "zero_hallucination_rate",
    "sin_dato_recall",
    "json_valid_rate",
    "mobile_photo_accuracy",
    "silent_error_rate",
    "human_review_catch_rate",
    "latency_ms",
    "vram_peak_mb",
    "kort_buzon_ocr_benchmark_v2.json",
    "kort_buzon_ocr_benchmark_v2.md",
    "files.download",
    "/tmp/kort_buzon_synth_v2",
    "write_suite_v2",
    "synthetic_only",
    "paid_api_invoked",
    "E08-P2",
    "NO-GO",
    "zstd",
    "pciutils",
    "fonts-dejavu-core",
    "tesseract-ocr",
    "tesseract-ocr-spa",
    "tesseract-ocr-fra",
    "tesseract-ocr-nld",
    "capture_output=True",
    "/api/tags",
    "models_from_tags_payload",
    "pull_failure_detail",
    "registry_miss_detail",
    "match_registry",
    "vlm_v1_raw",
    "vlm_v2_deterministic",
    "ocr_plus_vlm_v2",
    "ollama ps",
)


def load_notebook(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def code_cells(notebook: dict) -> list[str]:
    cells = []
    for cell in notebook.get("cells", []):
        if cell.get("cell_type") != "code":
            continue
        source = cell.get("source", "")
        if isinstance(source, list):
            source = "".join(source)
        cells.append(source)
    return cells


def check_notebook(path: Path) -> list[str]:
    problems: list[str] = []
    try:
        notebook = load_notebook(path)
    except json.JSONDecodeError as error:
        return [f"JSON inválido: {error}"]
    if notebook.get("nbformat") != 4:
        problems.append("nbformat distinto de 4")
    if not isinstance(notebook.get("cells"), list) or not notebook["cells"]:
        problems.append("el notebook no tiene celdas")
        return problems
    sources = code_cells(notebook)
    if len(sources) < 6:
        problems.append(f"se esperaban al menos 6 celdas de código y hay {len(sources)}")
    for index, source in enumerate(sources, start=1):
        try:
            ast.parse(source)
        except SyntaxError as error:
            problems.append(f"celda de código {index} no es Python: {error}")
    text = path.read_text(encoding="utf-8")
    for snippet in REQUIRED_SNIPPETS:
        if snippet not in text:
            problems.append(f"falta {snippet}")
    folded = text.casefold()
    for snippet in FORBIDDEN_SNIPPETS:
        if snippet.casefold() in folded:
            problems.append(f"contiene un elemento prohibido: {snippet}")
    if "sintétic" not in folded and "sintetic" not in folded:
        problems.append("el texto no explica que los documentos son sintéticos")
    if "t4" not in folded:
        problems.append("falta la duración orientativa en T4/L4")
    return problems


def check_notebook_v2(path: Path) -> list[str]:
    problems: list[str] = []
    try:
        notebook = load_notebook(path)
    except json.JSONDecodeError as error:
        return [f"JSON inválido: {error}"]
    if notebook.get("nbformat") != 4:
        problems.append("nbformat distinto de 4")
    if not isinstance(notebook.get("cells"), list) or not notebook["cells"]:
        problems.append("el notebook no tiene celdas")
        return problems
    sources = code_cells(notebook)
    if len(sources) < 6:
        problems.append(f"se esperaban al menos 6 celdas de código y hay {len(sources)}")
    for index, source in enumerate(sources, start=1):
        try:
            ast.parse(source)
        except SyntaxError as error:
            problems.append(f"celda de código {index} no es Python: {error}")
    text = path.read_text(encoding="utf-8")
    for snippet in REQUIRED_SNIPPETS_V2:
        if snippet not in text:
            problems.append(f"falta {snippet}")
    folded = text.casefold()
    for snippet in FORBIDDEN_SNIPPETS:
        if snippet.casefold() in folded:
            problems.append(f"contiene un elemento prohibido: {snippet}")
    if "sintétic" not in folded and "sintetic" not in folded:
        problems.append("el texto no explica que los documentos son sintéticos")
    if "t4" not in folded:
        problems.append("falta la duración orientativa en T4/L4")
    return problems
