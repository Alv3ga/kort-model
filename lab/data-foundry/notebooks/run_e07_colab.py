# KORT DATA FOUNDRY — E07 (Kortia V40 Conversacional + Contrato v4)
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

DATA = json.loads(gzip.decompress(base64.b64decode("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")).decode("utf-8"))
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
