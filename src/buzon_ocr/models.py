"""Selección de modelos de visión que caben en una GPU de 8 GB y contratos HTTP de Ollama."""

from __future__ import annotations

from buzon_ocr.constants import DEFAULT_MAX_DOCS, DEFAULT_MAX_MINUTES, LARGE_VRAM_MIB

DEFAULT_MODELS = ("qwen2.5vl:3b", "gemma3:4b", "granite3.2-vision:2b")
LARGE_VRAM_MODEL = "qwen2.5vl:7b"


def plan_models(vram_total_mib: int) -> list[str]:
    """qwen2.5vl:7b entra solo con 16 GiB o más. El trío compacto se conserva."""
    if isinstance(vram_total_mib, bool) or not isinstance(vram_total_mib, int):
        raise TypeError("VRAM debe ser un entero en MiB")
    if vram_total_mib < 1:
        raise ValueError("VRAM no positiva")
    models = [DEFAULT_MODELS[0]]
    if vram_total_mib >= LARGE_VRAM_MIB:
        models.append(LARGE_VRAM_MODEL)
    models.extend(DEFAULT_MODELS[1:])
    return models


def match_registry(requested: str, installed: list[dict]) -> dict | None:
    """Devuelve la etiqueta exacta y el digest sha256, o None si no se puede citar el artefacto."""
    if not isinstance(requested, str) or not requested.strip():
        raise ValueError("modelo pedido vacío")
    for item in installed:
        if not isinstance(item, dict):
            continue
        name = item.get("name")
        digest = item.get("digest")
        if not isinstance(name, str):
            continue
        bare = name.split("/")[-1]
        if name != requested and bare != requested:
            continue
        if not isinstance(digest, str) or not digest.startswith("sha256:") or len(digest) < 15:
            return None
        return {"requested": requested, "pulled_tag": name, "digest": digest}
    return None


def build_vision_request(model: str, prompt: str, image_base64: str) -> dict:
    if not model or not prompt or not image_base64:
        raise ValueError("faltan modelo, prompt o imagen")
    if image_base64.startswith("data:"):
        raise ValueError("la imagen debe ir en base64 puro")
    return {
        "model": model,
        "stream": False,
        "think": False,
        "messages": [
            {"role": "user", "content": prompt, "images": [image_base64]},
        ],
        "options": {"temperature": 0, "seed": 42, "num_predict": 500},
    }


def build_unload_request(model: str) -> dict:
    if not model:
        raise ValueError("falta el modelo a descargar de memoria")
    return {"model": model, "keep_alive": 0, "prompt": ""}


def within_budget(
    *,
    started_s: float,
    now_s: float,
    completed: int,
    max_docs: int = DEFAULT_MAX_DOCS,
    max_minutes: int = DEFAULT_MAX_MINUTES,
) -> bool:
    if max_docs < 1 or max_minutes < 1:
        raise ValueError("los topes deben ser positivos")
    if isinstance(completed, bool) or not isinstance(completed, int) or completed < 0:
        raise ValueError("completados debe ser un entero >= 0")
    if now_s < started_s:
        raise ValueError("el reloj del tope va hacia atrás")
    if completed >= max_docs:
        return False
    return (now_s - started_s) < max_minutes * 60
