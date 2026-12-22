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
    ollama_cells = [source for source in sources if "install.sh" in source]
    assert len(ollama_cells) == 1
    cell = ollama_cells[0]
    assert cell.index("zstd") < cell.index("install.sh")
    assert cell.index("pciutils") < cell.index("install.sh")
    assert "capture_output=True" in cell
    assert "text=True" in cell
    assert "check=False" in cell
    assert "ultimas_lineas" in cell
    assert "[-limite:]" in cell
    assert "limite: int = 40" in cell
    inference = [source for source in sources if '["ollama", "pull"' in source]
    assert len(inference) == 1
    runner = inference[0]
    assert "/api/tags" in runner
    assert "models_from_tags_payload" in runner
    assert "pull_failure_detail" in runner
    assert "registry_miss_detail" in runner
    assert "match_registry" in runner
    assert "sin digest sha256 tras el pull" not in runner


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
