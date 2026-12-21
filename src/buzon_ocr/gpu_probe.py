"""Lectura de la salida de nvidia-smi y de `ollama ps`. No inventa una GPU si el texto no la trae."""

from __future__ import annotations


def parse_nvidia_smi_csv(text: str) -> dict:
    """Lee `nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv,noheader,nounits`.

    Las cifras quedan en MiB, que es la unidad de esa consulta. Si hay varias GPU, se usa
    la de más memoria total.
    """
    rows = []
    for line in text.splitlines():
        if not line.strip():
            continue
        parts = [part.strip() for part in line.split(",")]
        if len(parts) < 3:
            raise ValueError(f"formato nvidia-smi inesperado: {line!r}")
        name, total_text, used_text = parts[0], parts[1], parts[2]
        if not name:
            raise ValueError("nvidia-smi devolvió una GPU sin nombre")
        total = int(total_text)
        used = int(used_text)
        if total < 1 or used < 0:
            raise ValueError("nvidia-smi devolvió memoria no positiva")
        rows.append({
            "name": name,
            "memory_total_mib": total,
            "memory_used_mib": used,
        })
    if not rows:
        raise ValueError("nvidia-smi no devolvió GPU")
    return max(rows, key=lambda row: int(row["memory_total_mib"]))


def ollama_reports_gpu(ps_text: str) -> bool:
    """True cuando `ollama ps` nombra GPU en la columna de procesador."""
    return "GPU" in ps_text.upper()
