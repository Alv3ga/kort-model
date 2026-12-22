"""Selección de modelos de visión que caben en una GPU de 8 GB y contratos HTTP de Ollama."""

from __future__ import annotations

import re

from buzon_ocr.constants import DEFAULT_MAX_DOCS, DEFAULT_MAX_MINUTES, LARGE_VRAM_MIB

DEFAULT_MODELS = ("qwen2.5vl:3b", "gemma3:4b", "granite3.2-vision:2b")
LARGE_VRAM_MODEL = "qwen2.5vl:7b"
_DIGEST_HEX = re.compile(r"^[0-9a-fA-F]{64}$")
_SHA256_PREFIX = "sha256:"
_PULL_TAIL_LINES = 40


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


def normalize_digest(digest: object) -> str | None:
    """Acepta 64 hex o sha256:<64 hex> y devuelve sha256:<64 hex en minúsculas>."""
    if not isinstance(digest, str):
        return None
    value = digest.strip()
    if value.lower().startswith(_SHA256_PREFIX):
        value = value[len(_SHA256_PREFIX) :]
    if not _DIGEST_HEX.fullmatch(value):
        return None
    return _SHA256_PREFIX + value.lower()


def _bare_tag(tag: str) -> str:
    return tag.split("/")[-1].strip()


def _tag_keys(tag: str) -> set[str]:
    bare = _bare_tag(tag)
    if not bare:
        return set()
    keys = {bare}
    if bare.endswith(":latest"):
        keys.add(bare[: -len(":latest")])
    elif ":" not in bare:
        keys.add(f"{bare}:latest")
    return keys


def tags_match(requested: str, candidate: object) -> bool:
    """Empareja name o model, ignorando el prefijo library/ y tolerando :latest."""
    if not isinstance(requested, str) or not requested.strip():
        return False
    if not isinstance(candidate, str) or not candidate.strip():
        return False
    return bool(_tag_keys(requested) & _tag_keys(candidate))


def _entry_tags(item: dict) -> list[str]:
    tags: list[str] = []
    for key in ("name", "model"):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            tags.append(value)
    return tags


def models_from_tags_payload(payload: object) -> list[dict]:
    """Lee GET /api/tags y conserva name, model y digest tal como los devolvió Ollama."""
    if not isinstance(payload, dict):
        return []
    models = payload.get("models", [])
    if not isinstance(models, list):
        return []
    installed: list[dict] = []
    for item in models:
        if isinstance(item, dict):
            installed.append(
                {
                    "name": item.get("name"),
                    "model": item.get("model"),
                    "digest": item.get("digest"),
                }
            )
    return installed


def match_registry(requested: str, installed: list[dict]) -> dict | None:
    """Devuelve la etiqueta exacta y el digest sha256:<64 hex>, o None si no se puede citar."""
    if not isinstance(requested, str) or not requested.strip():
        raise ValueError("modelo pedido vacío")
    for item in installed:
        if not isinstance(item, dict):
            continue
        tags = _entry_tags(item)
        if not any(tags_match(requested, tag) for tag in tags):
            continue
        digest = normalize_digest(item.get("digest"))
        if digest is None:
            return None
        name = item.get("name")
        pulled_tag = name if isinstance(name, str) and name.strip() else tags[0]
        return {"requested": requested, "pulled_tag": pulled_tag, "digest": digest}
    return None


def _tail_lines(text: str, limit: int = _PULL_TAIL_LINES) -> str:
    lines = [line for line in text.splitlines() if line.strip()]
    return "\n".join(lines[-limit:])


def pull_failure_detail(returncode: int, stdout: str = "", stderr: str = "") -> str:
    """Conserva el código y las últimas líneas de stderr/stdout/JSON del pull fallido."""
    parts = []
    if isinstance(stderr, str) and stderr.strip():
        parts.append(stderr)
    if isinstance(stdout, str) and stdout.strip():
        parts.append(stdout)
    combined = "\n".join(parts)
    tail = _tail_lines(combined) if combined.strip() else "sin salida de Ollama"
    return f"ollama pull código {returncode}: {tail}"


def registry_miss_detail(requested: str, installed: list[dict]) -> str:
    """Explica por qué /api/tags no permitió citar el modelo, sin un mensaje genérico."""
    seen: list[str] = []
    matched = False
    for item in installed:
        if not isinstance(item, dict):
            continue
        tags = _entry_tags(item)
        if any(tags_match(requested, tag) for tag in tags):
            matched = True
        seen.append(
            f"name={item.get('name')!r} model={item.get('model')!r} digest={item.get('digest')!r}"
        )
    snapshot = "; ".join(seen[-8:]) if seen else "registro vacío"
    if matched:
        return (
            f"tras el pull, {requested} está en /api/tags pero el digest no es 64 hex "
            f"ni sha256:<64 hex>. Registro: {snapshot}"
        )
    return (
        f"tras el pull, /api/tags no lista {requested} (name/model, :latest tolerado). "
        f"Registro: {snapshot}"
    )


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
