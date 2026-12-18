#!/usr/bin/env python3
"""Read-only bridge from Kort Mission Client into Founder Operator Loop (FOL).

Uses Founder Control's existing `tools.founder_operator_loop` governance primitives
(active lock, path allowlist, state machine, canonical RunLedger + RunContract,
operator brief) against an isolated runs_root without mutating founder-control.
"""

from __future__ import annotations

import argparse
import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _bootstrap_fol(fol_repo: Path) -> None:
    fol_root = str(fol_repo.resolve())
    if fol_root not in sys.path:
        sys.path.insert(0, fol_root)


def _cmd_begin(args: argparse.Namespace) -> dict:
    from tools.founder_operator_loop.ledger import ledger_path, save_ledger
    from tools.founder_operator_loop.lock import (
        LockStatus,
        acquire_writer_lock,
        create_active_lock,
        release_active_lock,
        release_writer_lock,
    )
    from tools.founder_operator_loop.model import (
        LEDGER_SCHEMA_VERSION,
        Phase,
        RunLedger,
        RunStatus,
    )
    from tools.founder_operator_loop.paths import assert_paths_allowed
    from tools.founder_operator_loop.run_contract import contract_from_ledger, write_run_contract
    from tools.founder_operator_loop.run_paths import brief_dir_path, resolve_run_dir
    from tools.founder_operator_loop.sha import resolve_git_branch, resolve_git_head
    from tools.founder_operator_loop.state_machine import assert_transition

    repo_root = Path(args.repo_root).resolve()
    runs_root = Path(args.runs_root).resolve()
    runs_root.mkdir(parents=True, exist_ok=True)

    allowed_paths = list(args.allowed_path or [])
    target_paths = list(args.target_path or [])
    if target_paths:
        assert_paths_allowed(target_paths, allowed_paths)

    base_sha = resolve_git_head(repo_root, synthetic=False)
    branch = resolve_git_branch(repo_root)
    run_id = uuid.uuid4().hex
    run_dir = resolve_run_dir(runs_root, run_id)
    run_dir.mkdir(parents=True, exist_ok=True)
    brief_dir = brief_dir_path(runs_root, run_id)
    brief_dir.mkdir(parents=True, exist_ok=True)

    create_active_lock(repo_root, runs_root, run_id)
    acquire_writer_lock(run_dir, run_id)
    try:
        now = _utc_now()
        ledger = RunLedger(
            schema_version=LEDGER_SCHEMA_VERSION,
            run_id=run_id,
            job_id=args.job_id,
            repo_root=str(repo_root),
            worktree=str(repo_root),
            branch=branch,
            base_sha=base_sha,
            head_sha=base_sha,
            allowed_paths=allowed_paths,
            forbidden_actions=[
                "git_push",
                "git_merge",
                "modify_main",
                "deploy",
                "send_email",
                "spend_money",
            ],
            current_phase=Phase.CREATED.value,
            completed_phases=[],
            status=RunStatus.ACTIVE.value,
            iteration_count=0,
            max_iterations=int(args.max_iterations),
            wall_clock_budget_seconds=float(args.wall_clock_budget),
            cost_budget=float(args.cost_budget),
            elapsed_seconds=0.0,
            estimated_consumption=0.0,
            implementer_adapter_id=args.provider_id,
            auditor_adapter_id="deterministic",
            scenario="kort_mission",
            synthetic=False,
            validation_profile="repo_default",
            run_mode="repo",
            brief_dir=str(brief_dir),
            created_at=now,
            updated_at=now,
            deadline_epoch=datetime.now(timezone.utc).timestamp() + float(args.wall_clock_budget),
        )
        write_run_contract(run_dir, contract_from_ledger(ledger))
        lpath = ledger_path(runs_root, run_id)
        save_ledger(lpath, ledger)

        # Advance strictly through FOL state machine: CREATED -> PREFLIGHT -> IMPLEMENTING
        assert_transition(Phase.CREATED, Phase.PREFLIGHT)
        ledger.completed_phases.append(Phase.CREATED.value)
        ledger.current_phase = Phase.PREFLIGHT.value
        ledger.updated_at = _utc_now()
        save_ledger(lpath, ledger)

        assert_transition(Phase.PREFLIGHT, Phase.IMPLEMENTING)
        ledger.completed_phases.append(Phase.PREFLIGHT.value)
        ledger.current_phase = Phase.IMPLEMENTING.value
        ledger.implementer_invocations = 1
        ledger.updated_at = _utc_now()
        save_ledger(lpath, ledger)

        return {
            "ok": True,
            "run_id": run_id,
            "job_id": args.job_id,
            "phase": ledger.current_phase,
            "status": ledger.status,
            "base_sha": base_sha,
            "branch": branch,
            "ledger_path": str(lpath),
            "brief_dir": str(brief_dir),
            "run_dir": str(run_dir),
        }
    except Exception:
        release_active_lock(repo_root, run_id)
        raise
    finally:
        release_writer_lock(run_dir, run_id)


def _cmd_record_evidence(args: argparse.Namespace) -> dict:
    from tools.founder_operator_loop.brief import write_briefs
    from tools.founder_operator_loop.ledger import ledger_path, load_ledger, save_ledger
    from tools.founder_operator_loop.lock import (
        LockStatus,
        acquire_writer_lock,
        release_active_lock,
        release_writer_lock,
        update_lock_status,
    )
    from tools.founder_operator_loop.model import (
        Phase,
        RunStatus,
        ValidationCheckResult,
    )
    from tools.founder_operator_loop.run_contract import (
        assert_ledger_matches_contract,
        load_run_contract,
    )
    from tools.founder_operator_loop.run_paths import resolve_run_dir
    from tools.founder_operator_loop.state_machine import assert_transition

    repo_root = Path(args.repo_root).resolve()
    runs_root = Path(args.runs_root).resolve()
    run_id = args.run_id
    run_dir = resolve_run_dir(runs_root, run_id)
    lpath = ledger_path(runs_root, run_id)
    evidence_payload = json.loads(Path(args.evidence_file).read_text(encoding="utf-8"))

    acquire_writer_lock(run_dir, run_id)
    try:
        ledger = load_ledger(lpath, requested_run_id=run_id)
        contract = load_run_contract(run_dir, requested_run_id=run_id)
        assert_ledger_matches_contract(ledger, contract)

        # Persist immutable copy of Kort/agent evidence inside FOL run directory
        (run_dir / "kort_mission_evidence.json").write_text(
            json.dumps(evidence_payload, indent=2, sort_keys=True),
            encoding="utf-8",
        )

        verification = evidence_payload.get("verification") or {}
        checks = verification.get("checks") or []
        ledger.validation_results = [
            ValidationCheckResult(
                name=str(c.get("name", "check")),
                command=["kort-verifier", str(c.get("name", "check"))],
                exit_code=0 if c.get("ok") else 1,
                passed=bool(c.get("ok")),
                stdout_tail=str(c.get("detail", ""))[:200],
                stderr_tail="",
                duration_seconds=0.0,
            )
            for c in checks
        ]
        ledger.estimated_consumption = float(evidence_payload.get("incrementalCostEur", 0.0) or 0.0)
        ledger.elapsed_seconds = float((evidence_payload.get("ack") or {}).get("durationMs", 0) or 0) / 1000.0

        passed = bool(verification.get("passed")) and evidence_payload.get("finalStatus") == "PASS"
        current = Phase(ledger.current_phase)

        if passed:
            for nxt in (Phase.VALIDATING, Phase.AUDITING, Phase.HUMAN_GATE_REQUIRED):
                assert_transition(current, nxt)
                ledger.completed_phases.append(current.value)
                ledger.current_phase = nxt.value
                current = nxt
            ledger.audit_round = 1
            ledger.audit_verdict = "APPROVE_FOR_READY"
            ledger.status = RunStatus.WAITING_HUMAN.value
            ledger.human_gate.state = "pending"
            ledger.human_gate.reason = "Kort mission verified PASS; ready for human gate closure."
            ledger.human_gate.evidence_summary = str(verification.get("summary", ""))
            ledger.human_gate.next_safe_action = "record-decision COMPLETE"
            ledger.updated_at = _utc_now()
            save_ledger(lpath, ledger)
            write_briefs(ledger, Path(ledger.brief_dir))
            update_lock_status(repo_root, run_id, LockStatus.WAITING_HUMAN)
        else:
            assert_transition(current, Phase.FAILED)
            ledger.completed_phases.append(current.value)
            ledger.current_phase = Phase.FAILED.value
            ledger.status = RunStatus.FAILED.value
            ledger.final_status = RunStatus.FAILED.value
            ledger.failure_reason = str(
                verification.get("summary")
                or evidence_payload.get("failureReason")
                or "verification_failed"
            )
            ledger.updated_at = _utc_now()
            save_ledger(lpath, ledger)
            write_briefs(ledger, Path(ledger.brief_dir))
            release_active_lock(repo_root, run_id)

        return {
            "ok": True,
            "run_id": run_id,
            "phase": ledger.current_phase,
            "status": ledger.status,
            "ledger_path": str(lpath),
            "brief_dir": ledger.brief_dir,
        }
    except Exception:
        release_active_lock(repo_root, run_id)
        raise
    finally:
        release_writer_lock(run_dir, run_id)


def main() -> int:
    parser = argparse.ArgumentParser(description="Kort -> FOL governance helper")
    parser.add_argument("--fol-repo", required=True)
    sub = parser.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("begin")
    b.add_argument("--repo-root", required=True)
    b.add_argument("--runs-root", required=True)
    b.add_argument("--job-id", required=True)
    b.add_argument("--provider-id", required=True)
    b.add_argument("--allowed-path", action="append", default=[])
    b.add_argument("--target-path", action="append", default=[])
    b.add_argument("--max-iterations", type=int, default=2)
    b.add_argument("--wall-clock-budget", type=float, default=300.0)
    b.add_argument("--cost-budget", type=float, default=0.0)

    r = sub.add_parser("record-evidence")
    r.add_argument("--repo-root", required=True)
    r.add_argument("--runs-root", required=True)
    r.add_argument("--run-id", required=True)
    r.add_argument("--evidence-file", required=True)

    args = parser.parse_args()
    _bootstrap_fol(Path(args.fol_repo))

    try:
        if args.cmd == "begin":
            out = _cmd_begin(args)
        else:
            out = _cmd_record_evidence(args)
        print(json.dumps(out, indent=2, sort_keys=True))
        return 0
    except Exception as exc:  # fail-closed
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
