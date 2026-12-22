"""Contrato del notebook v2: Tesseract, A/B, digest sin prefijo y splits intactos."""

from __future__ import annotations

import ast
from pathlib import Path

from buzon_ocr.constants import E08_P2_ATTEMPT_4, SEALED_SPLIT_NAMES
from buzon_ocr.notebook_contract import check_notebook_v2, code_cells, load_notebook

ROOT = Path(__file__).resolve().parents[1]
NOTEBOOK = ROOT / "notebooks" / "KORT_BUZON_OCR_BENCHMARK_V2_Colab_GPU.ipynb"
NOTEBOOK_V1 = ROOT / "notebooks" / "KORT_BUZON_OCR_BENCHMARK_Colab_GPU.ipynb"


def test_el_notebook_v2_cumple_el_contrato():
    assert NOTEBOOK.is_file()
    problems = check_notebook_v2(NOTEBOOK)
    assert problems == []
    notebook = load_notebook(NOTEBOOK)
    sources = code_cells(notebook)
    assert len(sources) >= 6
    for index, source in enumerate(sources, start=1):
        ast.parse(source, filename=f"celda-v2-{index}.py")
    text = NOTEBOOK.read_text(encoding="utf-8")
    assert "Alv3ga/kort-model" in text
    ollama_cells = [source for source in sources if "install.sh" in source]
    assert len(ollama_cells) == 1
    cell = ollama_cells[0]
    assert cell.index("zstd") < cell.index("install.sh")
    assert cell.index("pciutils") < cell.index("install.sh")
    assert "tesseract-ocr-spa" in cell
    assert "capture_output=True" in cell
    inference = [source for source in sources if '["ollama", "pull"' in source]
    assert len(inference) == 1
    runner = inference[0]
    assert "match_registry" in runner
    assert "process_model_output" in runner
    assert "vlm_v1_raw" in text
    assert "ocr_plus_vlm_v2" in text
    assert "vlm_v2_deterministic" in text


def test_e08_sigue_en_no_go_y_el_notebook_v1_permanece():
    assert E08_P2_ATTEMPT_4 == "NO-GO"
    assert NOTEBOOK_V1.is_file()
    notebook_text = NOTEBOOK.read_text(encoding="utf-8")
    for name in SEALED_SPLIT_NAMES:
        assert name not in notebook_text
