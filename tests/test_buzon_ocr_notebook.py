"""Contrato del notebook de Colab: JSON válido, Python en cada celda y sin datos sellados."""

from __future__ import annotations

import ast
from pathlib import Path

from buzon_ocr.constants import E08_P2_ATTEMPT_4, SEALED_SPLIT_NAMES
from buzon_ocr.notebook_contract import check_notebook, code_cells, load_notebook

ROOT = Path(__file__).resolve().parents[1]
NOTEBOOK = ROOT / "notebooks" / "KORT_BUZON_OCR_BENCHMARK_Colab_GPU.ipynb"
DENYLIST_FILES = {
    ROOT / "src" / "buzon_ocr" / "constants.py",
    ROOT / "src" / "buzon_ocr" / "notebook_contract.py",
}


def test_el_notebook_cumple_el_contrato():
    assert NOTEBOOK.is_file()
    problems = check_notebook(NOTEBOOK)
    assert problems == []
    notebook = load_notebook(NOTEBOOK)
    assert notebook["nbformat"] == 4
    sources = code_cells(notebook)
    assert len(sources) >= 6
    for index, source in enumerate(sources, start=1):
        ast.parse(source, filename=f"celda-{index}.py")
    assert "Alv3ga/kort-model" in NOTEBOOK.read_text(encoding="utf-8")


def test_e08_sigue_en_no_go_y_los_splits_sellados_no_se_tocan():
    assert E08_P2_ATTEMPT_4 == "NO-GO"
    notebook_text = NOTEBOOK.read_text(encoding="utf-8")
    for name in SEALED_SPLIT_NAMES:
        assert name not in notebook_text
    for path in (ROOT / "src" / "buzon_ocr").rglob("*.py"):
        if path.resolve() in {item.resolve() for item in DENYLIST_FILES}:
            continue
        text = path.read_text(encoding="utf-8")
        for name in SEALED_SPLIT_NAMES:
            assert name not in text
