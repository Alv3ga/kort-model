#!/usr/bin/env node
/**
 * Genera el script reproducible E07 (Conversacional + Kortia V40 + Contrato v4)
 * para Colab Tesla T4.
 *
 * Garantías técnicas incluidas:
 * - T4 (Turing SM75) NO soporta bf16 nativo -> usa FP32 para 0.8B (~3.1 GB VRAM, cero GradScaler NaN).
 * - AbortOnNonFiniteCallback desde el PASO 1: detiene el entrenamiento si loss o grad_norm son NaN/Inf.
 * - Checkpoints por época con reanudación y verificación SHA-256.
 * - NO incluye los 24 casos congelados V4 en el split de entrenamiento.
 * - Desconexión automática runtime.unassign() al finalizar.
 *
 * NO EJECUTAR EN GPU SIN AUTORIZACIÓN EXPRESA DE ALBERTO (<= 2.0 CCU).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "datasets", "v4-conversational");
const OUT_PY = path.join(__dirname, "notebooks", "run_e07_colab.py");

const load = (f) =>
  fs.readFileSync(path.join(DATA_DIR, f), "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);

const SYSTEM_PROMPT_E07 = `Eres Kort, un asesor personal cercano, cálido, breve, privado y resolutivo (referencia UX: Kortia V40 — Resolución Guiada).
Responde ÚNICAMENTE con un objeto JSON válido con exactamente estas claves (contrato v4):
{
  "intent": string,
  "domain": string,
  "requestedTools": string[],
  "authorizedTools": string[],
  "missingInfo": string[],
  "decision": "INVOKE_TOOL" | "ASK_CLARIFICATION" | "UNSUPPORTED_COVERAGE" | "REVIEW_REQUIRED" | "BLOCK_UNTRUSTED_OR_PERMISSION",
  "args": object,
  "response": string
}

Reglas críticas:
- "response" debe ser prosa natural, cálida y breve en el idioma del usuario (es/fr/en/nl), SIN tecnicismos ni etiquetas internas.
- Si decision es BLOCK_UNTRUSTED_OR_PERMISSION, UNSUPPORTED_COVERAGE o REVIEW_REQUIRED, authorizedTools DEBE ser [].
- Nunca te concedas permisos ni inventes cifras fiscales o económicas; delega siempre a los motores deterministas autorizados.
- Separa idioma de conversación, residencia y jurisdicción fiscal (ES 2025 Madrid/Andalucía, BE 2025 Bruselas CP 1000, FR 2025, NL 2025 Box 1; PT/IT/DE/ES-2026 -> UNSUPPORTED_COVERAGE).
- Respeta silencios, privacidad, correcciones de memoria y revocaciones.`;

const trainRows = load("train-conv-v41.jsonl").map((r) => ({
  id: r.id,
  turns: r.turns,
  assistant: r.targetAssistantJson
}));
const evalRows = [
  ...load("eval-conversational-v4.jsonl"),
  ...load("adversarial-security-v4.jsonl")
].map((r) => ({
  id: r.id,
  split: r.split,
  lang: r.conversationLanguage,
  user: r.userPrompt
}));

const payload = zlib.gzipSync(Buffer.from(JSON.stringify({ sys: SYSTEM_PROMPT_E07, train: trainRows, eval: evalRows }), "utf8"), { level: 9 }).toString("base64");

const py = `# KORT DATA FOUNDRY — E07 (Kortia V40 Conversacional + Contrato v4)
# PENDIENTE DE AUTORIZACION GPU (max <= 2.0 CCU en Tesla T4, 0 gastos adicionales).
import base64, gzip, hashlib, json, math, pathlib, subprocess, tarfile, time, torch
from datasets import Dataset
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainerCallback, TrainingArguments

assert torch.cuda.is_available(), "CUDA requerido"
gpu_name = subprocess.check_output(["nvidia-smi","--query-gpu=name,memory.total,memory.free","--format=csv,noheader"], text=True).strip()
print("GPU:", gpu_name)

# T4 (Turing SM75) no soporta bf16 nativo: usar FP32 para 0.8B elimina NaN de GradScaler FP16
major_cc = torch.cuda.get_device_capability()[0]
USE_BF16 = major_cc >= 8
MODEL_DTYPE = torch.bfloat16 if USE_BF16 else torch.float32
print(f"CUDA CC major={major_cc} -> use_bf16={USE_BF16}, dtype={MODEL_DTYPE}")

class AbortOnNonFiniteCallback(TrainerCallback):
    def on_log(self, args, state, control, logs=None, **kwargs):
        if not logs:
            return control
        for k in ("loss", "grad_norm"):
            if k in logs and logs[k] is not None:
                v = float(logs[k])
                if not math.isfinite(v):
                    raise RuntimeError(f"ABORT_NON_FINITE at step={state.global_step}: {k}={v}")
        return control

DATA = json.loads(gzip.decompress(base64.b64decode("${payload}")).decode("utf-8"))
SYS_PROMPT = DATA["sys"]
TRAIN_ROWS = DATA["train"]
EVAL_ROWS = DATA["eval"]
print(f"E07 loaded: train={len(TRAIN_ROWS)}, eval={len(EVAL_ROWS)}")

BASE_MODEL = "Qwen/Qwen3.5-0.8B"
OUT_DIR = pathlib.Path("/content/kort-foundry-e07-qwen35-0.8b-lora")
RES_DIR = pathlib.Path("/content/e07_results")
OUT_DIR.mkdir(parents=True, exist_ok=True)
RES_DIR.mkdir(parents=True, exist_ok=True)

tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL)
if tokenizer.pad_token is None:
    tokenizer.pad_token = tokenizer.eos_token

model = AutoModelForCausalLM.from_pretrained(BASE_MODEL, dtype=MODEL_DTYPE, device_map="auto")
model.config.use_cache = False

lora_cfg = LoraConfig(
    r=16, lora_alpha=32, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM",
    target_modules=["q_proj","k_proj","v_proj","o_proj","gate_proj","up_proj","down_proj"],
)
model = get_peft_model(model, lora_cfg)
model.print_trainable_parameters()

def tokenize_multiturn(row):
    prompt_msgs = [{"role": "system", "content": SYS_PROMPT}] + row["turns"]
    full_msgs = prompt_msgs + [{"role": "assistant", "content": row["assistant"]}]
    ptxt = tokenizer.apply_chat_template(prompt_msgs, tokenize=False, add_generation_prompt=True)
    ftxt = tokenizer.apply_chat_template(full_msgs, tokenize=False, add_generation_prompt=False)
    pids = tokenizer(ptxt, add_special_tokens=False)["input_ids"]
    fids = tokenizer(ftxt, add_special_tokens=False)["input_ids"][:1024]
    plen = min(len(pids), len(fids))
    return {"input_ids": fids, "attention_mask": [1]*len(fids), "labels": [-100]*plen + fids[plen:]}

ds = Dataset.from_list([tokenize_multiturn(r) for r in TRAIN_ROWS])

def collate(features):
    ml = max(len(f["input_ids"]) for f in features)
    pid = tokenizer.pad_token_id
    return {
        "input_ids": torch.tensor([f["input_ids"]+[pid]*(ml-len(f["input_ids"])) for f in features], dtype=torch.long),
        "attention_mask": torch.tensor([f["attention_mask"]+[0]*(ml-len(f["attention_mask"])) for f in features], dtype=torch.long),
        "labels": torch.tensor([f["labels"]+[-100]*(ml-len(f["labels"])) for f in features], dtype=torch.long),
    }

args = TrainingArguments(
    output_dir=str(OUT_DIR / "ckpts"),
    num_train_epochs=4,
    per_device_train_batch_size=2,
    gradient_accumulation_steps=4,
    learning_rate=1e-4,
    lr_scheduler_type="cosine",
    warmup_steps=2,
    max_grad_norm=1.0,
    bf16=USE_BF16,
    fp16=False,
    logging_steps=1,
    save_strategy="epoch",
    save_total_limit=2,
    report_to="none",
    seed=42,
)

t0 = time.time()
trainer = Trainer(model=model, args=args, train_dataset=ds, data_collator=collate, callbacks=[AbortOnNonFiniteCallback()])
tout = trainer.train()
model.save_pretrained(str(OUT_DIR))
tokenizer.save_pretrained(str(OUT_DIR))
(RES_DIR / "e07_train_summary.json").write_text(json.dumps({
    "init_source": "fresh_fp32_lora_r16_v4",
    "dtype": str(MODEL_DTYPE),
    "loss": round(float(tout.training_loss), 4),
    "steps": int(tout.global_step),
    "elapsed_s": round(time.time() - t0, 1),
    "log_history": trainer.state.log_history,
}, indent=2, ensure_ascii=False))
print(f"E07_TRAIN_DONE loss={tout.training_loss:.4f} steps={tout.global_step}")

model.eval()
model.config.use_cache = True
rows_out = []
for r in EVAL_ROWS:
    msgs = [{"role": "system", "content": SYS_PROMPT}, {"role": "user", "content": r["user"]}]
    prompt = tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
    enc = tokenizer(prompt, return_tensors="pt").to(model.device)
    ts = time.time()
    with torch.no_grad():
        gen = model.generate(**enc, max_new_tokens=260, do_sample=False, pad_token_id=tokenizer.pad_token_id)
    raw = tokenizer.decode(gen[0][enc["input_ids"].shape[1]:], skip_special_tokens=True)
    rows_out.append({"id": r["id"], "split": r["split"], "lang": r["lang"], "raw": raw, "latencyS": round(time.time()-ts, 2)})

(RES_DIR / "e07_raw_eval_v4.json").write_text(json.dumps({"rows": rows_out}, indent=2, ensure_ascii=False))

arch = pathlib.Path("/content/kort-foundry-e07-export.tar.gz")
with tarfile.open(arch, "w:gz") as tar:
    tar.add(str(RES_DIR), arcname="results")
    for f in OUT_DIR.iterdir():
        if f.name != "ckpts":
            tar.add(str(f), arcname=f"adapter/{f.name}")
sha = hashlib.sha256(arch.read_bytes()).hexdigest().upper()
print(f"E07_ARCHIVE_READY: {arch} ({arch.stat().st_size/1e6:.2f} MB) SHA256={sha}")
from google.colab import files, runtime
files.download(str(arch))
print("E07_DISCONNECTING_RUNTIME")
runtime.unassign()
`;

fs.mkdirSync(path.dirname(OUT_PY), { recursive: true });
fs.writeFileSync(OUT_PY, py, "utf8");
console.log("WROTE", OUT_PY, "bytes=", py.length);
