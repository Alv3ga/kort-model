"""
Kort Data Foundry — Runtime de Checkpoints, Recuperacion y Guarda de CCU para Google Colab.

Politicas inmutables:
1. Nunca adquirir unidades adicionales sin autorizacion humana explicita.
2. Bloquear aceleradores de alto consumo (A100/H100) salvo ALLOW_HIGH_TIER_GPU = True.
3. Impedir repeticiones redundantes mediante fingerprint SHA-256 en run_registry.json (Google Drive).
4. Persistir checkpoints atomicos con manifiesto SHA-256 y recuperacion automatica ante desconexiones.
5. Detener el entrenamiento limpiamente antes de superar max_ccu_for_run y liberar el runtime al terminar.
"""

from __future__ import annotations

import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple


# Tasas de planificacion por acelerador (CCU/hora).
# Actualizar con la tasa real mostrada en Colab -> Entorno de ejecucion -> Ver recursos.
DEFAULT_PLANNING_CCU_PER_HOUR: Dict[str, float] = {
    "CPU": 0.08,
    "T4": 1.50,
    "L4": 2.50,
    "V100": 4.50,
    "TPU": 2.90,
    "A100-40GB": 10.00,
    "A100-80GB": 12.00,
    "H100": 20.00,
}

HIGH_TIER_GPUS = {"A100-40GB", "A100-80GB", "H100"}


def _atomic_write_json(path: pathlib.Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + f".tmp.{os.getpid()}")
    data = json.dumps(payload, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    tmp_path.write_text(data, encoding="utf-8")
    os.replace(tmp_path, path)


def _sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def compute_experiment_fingerprint(
    workstream: str,
    task_type: str,
    base_model: str,
    dataset_sha256: str,
    hyperparams: Dict[str, Any],
    eval_target: str = "",
) -> str:
    canonical = json.dumps(
        {
            "workstream": workstream.strip().lower(),
            "taskType": task_type.strip().lower(),
            "baseModel": base_model.strip().lower(),
            "datasetSha256": dataset_sha256.strip().lower(),
            "hyperparams": hyperparams,
            "evalTarget": eval_target.strip().lower(),
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:20]


def detect_accelerator() -> Tuple[str, str]:
    """Detecta el acelerador actual sin lanzar cargas pesadas."""
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        upper = out.upper()
        if "H100" in upper:
            return "H100", out
        if "A100" in upper:
            return ("A100-80GB" if "80" in upper else "A100-40GB"), out
        if "L4" in upper:
            return "L4", out
        if "V100" in upper:
            return "V100", out
        if "T4" in upper:
            return "T4", out
        return "GPU_OTHER", out
    except Exception:
        if os.environ.get("COLAB_TPU_ADDR") or os.environ.get("TPU_NAME"):
            return "TPU", "Colab TPU"
        return "CPU", "CPU-only"


@dataclass
class ColabRunGuardConfig:
    run_id: str
    workstream: str
    experiment_fingerprint: str
    checkpoint_root: pathlib.Path
    max_ccu_for_run: float = 5.0
    verified_ccu_per_hour: Optional[float] = None
    allow_high_tier_gpu: bool = False
    allow_redundant_rerun: bool = False
    save_every_minutes: float = 12.0
    keep_last_n: int = 3
    auto_purchase_allowed: bool = field(default=False, init=False)

    def __post_init__(self) -> None:
        self.checkpoint_root = pathlib.Path(self.checkpoint_root)
        if self.max_ccu_for_run <= 0:
            raise ValueError("max_ccu_for_run debe ser > 0")


class ColabCheckpointManager:
    """Gestiona checkpoints en Google Drive con integridad SHA-256 y fallback automatico."""

    def __init__(self, config: ColabRunGuardConfig) -> None:
        self.config = config
        self.run_dir = self.config.checkpoint_root / self.config.run_id
        self.registry_path = self.config.checkpoint_root / "run_registry.json"
        self.run_dir.mkdir(parents=True, exist_ok=True)
        self.start_monotonic = time.monotonic()
        self.accelerator_tier, self.accelerator_raw = detect_accelerator()
        self.rate_ccu_per_hour = (
            float(self.config.verified_ccu_per_hour)
            if self.config.verified_ccu_per_hour is not None
            else DEFAULT_PLANNING_CCU_PER_HOUR.get(self.accelerator_tier, 2.5)
        )

    def _load_registry(self) -> Dict[str, Any]:
        if not self.registry_path.exists():
            return {"version": 1, "autoPurchaseAllowed": False, "runs": {}}
        try:
            data = json.loads(self.registry_path.read_text(encoding="utf-8"))
            data["autoPurchaseAllowed"] = False
            data.setdefault("runs", {})
            return data
        except Exception:
            return {"version": 1, "autoPurchaseAllowed": False, "runs": {}}

    def _save_registry(self, registry: Dict[str, Any]) -> None:
        registry["autoPurchaseAllowed"] = False
        _atomic_write_json(self.registry_path, registry)

    def preflight_check(self, require_gpu: bool = True) -> Dict[str, Any]:
        """Verifica acelerador, anti-redundancia y techo de CCU antes de entrenar."""
        if require_gpu and self.accelerator_tier == "CPU":
            raise RuntimeError(
                "PREFLIGHT_ABORT: Se solicito entrenamiento GPU pero el entorno actual es CPU."
            )
        if self.accelerator_tier in HIGH_TIER_GPUS and not self.config.allow_high_tier_gpu:
            raise RuntimeError(
                f"PREFLIGHT_ABORT_HIGH_TIER_GPU: Detectada {self.accelerator_tier} "
                f"(~{self.rate_ccu_per_hour:.2f} CCU/h). Cambia a T4/L4 o activa allow_high_tier_gpu=True "
                "solo con aprobacion explicita de Alberto."
            )

        registry = self._load_registry()
        existing = registry["runs"].get(self.config.experiment_fingerprint)
        if (
            existing
            and existing.get("status") == "completed"
            and existing.get("runId") != self.config.run_id
            and not self.config.allow_redundant_rerun
        ):
            raise RuntimeError(
                f"PREFLIGHT_ABORT_REDUNDANT: Experimento {self.config.experiment_fingerprint} "
                f"ya completado en runId={existing.get('runId')}. No se repiten pruebas redundantes."
            )

        resume_ckpt = self.find_latest_valid_checkpoint()
        registry["runs"][self.config.experiment_fingerprint] = {
            "runId": self.config.run_id,
            "workstream": self.config.workstream,
            "status": "running",
            "accelerator": self.accelerator_tier,
            "rateCcuPerHour": self.rate_ccu_per_hour,
            "maxCcuForRun": self.config.max_ccu_for_run,
            "resumedFrom": str(resume_ckpt) if resume_ckpt else None,
            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        self._save_registry(registry)

        return {
            "accelerator": self.accelerator_tier,
            "acceleratorRaw": self.accelerator_raw,
            "rateCcuPerHour": self.rate_ccu_per_hour,
            "maxCcuForRun": self.config.max_ccu_for_run,
            "resumeCheckpoint": str(resume_ckpt) if resume_ckpt else None,
            "autoPurchaseAllowed": False,
        }

    def estimated_ccu_spent(self) -> float:
        elapsed_hours = max(0.0, (time.monotonic() - self.start_monotonic) / 3600.0)
        return round(elapsed_hours * self.rate_ccu_per_hour, 4)

    def should_stop_for_budget(self, safety_margin_ratio: float = 0.92) -> bool:
        return self.estimated_ccu_spent() >= (self.config.max_ccu_for_run * safety_margin_ratio)

    def seal_checkpoint_dir(self, ckpt_dir: pathlib.Path, step: int, extra: Optional[Dict[str, Any]] = None) -> pathlib.Path:
        """Calcula SHA-256 de los archivos del checkpoint para verificar integridad al reanudar."""
        files_sha: Dict[str, str] = {}
        for item in sorted(ckpt_dir.rglob("*")):
            if item.is_file() and item.name != "kort_checkpoint_manifest.json":
                rel = item.relative_to(ckpt_dir).as_posix()
                files_sha[rel] = _sha256_file(item)

        manifest = {
            "schemaVersion": 1,
            "runId": self.config.run_id,
            "experimentFingerprint": self.config.experiment_fingerprint,
            "step": step,
            "ccuSpentSoFar": self.estimated_ccu_spent(),
            "savedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "filesSha256": files_sha,
            "extra": extra or {},
        }
        manifest_path = ckpt_dir / "kort_checkpoint_manifest.json"
        _atomic_write_json(manifest_path, manifest)
        self._prune_old_hf_checkpoints()
        return manifest_path

    def verify_checkpoint_dir(self, ckpt_dir: pathlib.Path) -> bool:
        if not ckpt_dir.is_dir():
            return False
        manifest_path = ckpt_dir / "kort_checkpoint_manifest.json"
        if manifest_path.exists():
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                files_sha = manifest.get("filesSha256", {})
                if not files_sha:
                    return False
                for rel, expected in files_sha.items():
                    target = ckpt_dir / rel
                    if not target.is_file() or _sha256_file(target) != expected:
                        return False
                return True
            except Exception:
                return False
        # Compatibilidad con checkpoints estandar de HuggingFace antes del sellado
        has_state = (ckpt_dir / "trainer_state.json").is_file()
        has_weights = any(
            (ckpt_dir / fname).is_file()
            for fname in ("adapter_model.safetensors", "adapter_model.bin", "model.safetensors", "pytorch_model.bin")
        )
        return has_state and has_weights

    def find_latest_valid_checkpoint(self) -> Optional[pathlib.Path]:
        """Busca el checkpoint mas reciente valido; retrocede automaticamente si el ultimo esta corrupto."""
        candidates: List[Tuple[int, pathlib.Path]] = []
        for entry in self.run_dir.iterdir():
            if entry.is_dir() and entry.name.startswith("checkpoint-"):
                suffix = entry.name.split("checkpoint-", 1)[1]
                if suffix.isdigit():
                    candidates.append((int(suffix), entry))
        candidates.sort(key=lambda pair: pair[0], reverse=True)
        for _, ckpt_dir in candidates:
            if self.verify_checkpoint_dir(ckpt_dir):
                return ckpt_dir
        return None

    def _prune_old_hf_checkpoints(self) -> None:
        if self.config.keep_last_n < 1:
            return
        candidates: List[Tuple[int, pathlib.Path]] = []
        for entry in self.run_dir.iterdir():
            if entry.is_dir() and entry.name.startswith("checkpoint-"):
                suffix = entry.name.split("checkpoint-", 1)[1]
                if suffix.isdigit():
                    candidates.append((int(suffix), entry))
        candidates.sort(key=lambda pair: pair[0], reverse=True)
        for _, old_dir in candidates[self.config.keep_last_n :]:
            shutil.rmtree(old_dir, ignore_errors=True)

    def mark_finished(self, status: str = "completed", notes: str = "") -> None:
        registry = self._load_registry()
        entry = registry["runs"].get(self.config.experiment_fingerprint, {})
        entry.update(
            {
                "runId": self.config.run_id,
                "workstream": self.config.workstream,
                "status": status,
                "ccuSpentEstimate": self.estimated_ccu_spent(),
                "notes": notes,
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
        )
        registry["runs"][self.config.experiment_fingerprint] = entry
        self._save_registry(registry)


def build_hf_trainer_callback(manager: ColabCheckpointManager):
    """
    Construye un `transformers.TrainerCallback` que:
    - Fuerza guardado periodico por tiempo (`save_every_minutes`) ademas de por pasos.
    - Sella cada checkpoint con SHA-256 en Google Drive.
    - Detiene limpiamente el entrenamiento antes de exceder `max_ccu_for_run`.
    """
    from transformers import TrainerCallback

    class KortColabCheckpointGuardCallback(TrainerCallback):
        def __init__(self) -> None:
            self._last_save_monotonic = time.monotonic()

        def on_step_end(self, args, state, control, **kwargs):
            now_m = time.monotonic()
            minutes_since_save = (now_m - self._last_save_monotonic) / 60.0
            if minutes_since_save >= manager.config.save_every_minutes:
                control.should_save = True
            if manager.should_stop_for_budget():
                print(
                    f"[KORT-CCU-GUARD] Limite de presupuesto del experimento alcanzado "
                    f"(~{manager.estimated_ccu_spent():.2f}/{manager.config.max_ccu_for_run:.2f} CCU). "
                    "Guardando checkpoint de emergencia y deteniendo sin compras adicionales."
                )
                control.should_save = True
                control.should_training_stop = True
            return control

        def on_save(self, args, state, control, **kwargs):
            ckpt_dir = pathlib.Path(args.output_dir) / f"checkpoint-{state.global_step}"
            if ckpt_dir.is_dir():
                manager.seal_checkpoint_dir(ckpt_dir, step=int(state.global_step))
                self._last_save_monotonic = time.monotonic()
            return control

    return KortColabCheckpointGuardCallback()


class ResumableJsonlRunner:
    """
    Ejecutor por lotes reanudable para generacion de datos sinteticos o evaluaciones LLM en Colab.
    Persiste progreso cada `checkpoint_every` items y evita repetir items ya procesados.
    """

    def __init__(self, manager: ColabCheckpointManager, output_jsonl: pathlib.Path, checkpoint_every: int = 5) -> None:
        self.manager = manager
        self.output_jsonl = pathlib.Path(output_jsonl)
        self.state_path = self.manager.run_dir / "batch_state.json"
        self.checkpoint_every = max(1, int(checkpoint_every))

    def _load_completed_ids(self) -> Dict[str, Any]:
        if not self.state_path.exists():
            return {"completedIds": [], "ccuSpentEstimate": 0.0}
        try:
            return json.loads(self.state_path.read_text(encoding="utf-8"))
        except Exception:
            return {"completedIds": [], "ccuSpentEstimate": 0.0}

    def run(
        self,
        items: Iterable[Dict[str, Any]],
        process_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
        id_key: str = "id",
    ) -> Dict[str, Any]:
        state = self._load_completed_ids()
        completed = set(state.get("completedIds", []))
        processed_now = 0
        stopped_for_budget = False
        self.output_jsonl.parent.mkdir(parents=True, exist_ok=True)

        with self.output_jsonl.open("a", encoding="utf-8") as out_fh:
            for idx, item in enumerate(items):
                item_id = str(item.get(id_key, idx))
                if item_id in completed:
                    continue
                if self.manager.should_stop_for_budget():
                    stopped_for_budget = True
                    break
                result = process_fn(item)
                out_fh.write(json.dumps(result, ensure_ascii=False) + "\n")
                out_fh.flush()
                os.fsync(out_fh.fileno())
                completed.add(item_id)
                processed_now += 1
                if processed_now % self.checkpoint_every == 0:
                    _atomic_write_json(
                        self.state_path,
                        {
                            "completedIds": sorted(completed),
                            "ccuSpentEstimate": self.manager.estimated_ccu_spent(),
                            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        },
                    )

        _atomic_write_json(
            self.state_path,
            {
                "completedIds": sorted(completed),
                "ccuSpentEstimate": self.manager.estimated_ccu_spent(),
                "stoppedForBudget": stopped_for_budget,
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            },
        )
        return {
            "completedTotal": len(completed),
            "processedThisRun": processed_now,
            "stoppedForBudget": stopped_for_budget,
            "ccuSpentEstimate": self.manager.estimated_ccu_spent(),
        }


def safe_unassign_colab_runtime(auto_disconnect: bool = True) -> bool:
    """Libera el entorno de ejecucion de Colab al finalizar para no quemar CCU en inactividad."""
    if not auto_disconnect:
        return False
    try:
        from google.colab import runtime  # type: ignore

        print("[KORT-CCU-GUARD] Liberando runtime de Colab para evitar consumo inactivo de CCU...")
        runtime.unassign()
        return True
    except Exception:
        return False
