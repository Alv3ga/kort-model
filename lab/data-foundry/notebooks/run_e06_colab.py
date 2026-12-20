# KORT DATA FOUNDRY — E06 Especialización Económica (FP16 LoRA, assistant-only loss)
# Autorizado: <= 2.0 CCU en Tesla T4, datos 100% sintéticos, checkpoints + desconexión final.
import base64, gzip, hashlib, json, os, pathlib, subprocess, tarfile, time, torch
from datasets import Dataset
from peft import LoraConfig, PeftModel, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainingArguments

t_start = time.time()
assert torch.cuda.is_available(), "CUDA requerido (Tesla T4)"
print("GPU:", subprocess.check_output(["nvidia-smi","--query-gpu=name,memory.total,memory.free","--format=csv,noheader"], text=True).strip())

_DATA = json.loads(gzip.decompress(base64.b64decode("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")).decode("utf-8"))
SYS_PROMPT = _DATA["sys"]
TRAIN_ROWS = _DATA["train"]
EVAL_ROWS = _DATA["eval"]
print(f"E06 data loaded: train={len(TRAIN_ROWS)}, eval={len(EVAL_ROWS)}")

BASE_MODEL = "Qwen/Qwen3.5-0.8B"
OUT_DIR = pathlib.Path("/content/kort-foundry-e06-qwen35-0.8b-lora")
RES_DIR = pathlib.Path("/content/e06_results")
OUT_DIR.mkdir(parents=True, exist_ok=True)
RES_DIR.mkdir(parents=True, exist_ok=True)

tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL)
if tokenizer.pad_token is None:
    tokenizer.pad_token = tokenizer.eos_token

model = AutoModelForCausalLM.from_pretrained(
    BASE_MODEL,
    torch_dtype=torch.float16,
    device_map="auto"
)
model.config.use_cache = False

e05_dir = pathlib.Path("/content/kort-foundry-e05-qwen35-0.8b-lora")
if e05_dir.is_dir():
    print("Continuing from E05 adapter:", e05_dir)
    model = PeftModel.from_pretrained(model, str(e05_dir), is_trainable=True)
    init_source = "continued_from_e05"
else:
    print("Initializing fresh FP16 LoRA r=16 alpha=32 (fresh runtime)")
    lora_cfg = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    )
    model = get_peft_model(model, lora_cfg)
    init_source = "fresh_fp16_lora_r16"

model.print_trainable_parameters()

def tokenize_assistant_only(row):
    prompt_msgs = [
        {"role": "system", "content": SYS_PROMPT},
        {"role": "user", "content": row["user"]},
    ]
    full_msgs = prompt_msgs + [{"role": "assistant", "content": row["assistant"]}]
    prompt_txt = tokenizer.apply_chat_template(prompt_msgs, tokenize=False, add_generation_prompt=True)
    full_txt = tokenizer.apply_chat_template(full_msgs, tokenize=False, add_generation_prompt=False)
    prompt_ids = tokenizer(prompt_txt, add_special_tokens=False)["input_ids"]
    full_ids = tokenizer(full_txt, add_special_tokens=False)["input_ids"]
    if len(full_ids) > 1024:
        full_ids = full_ids[:1024]
    p_len = min(len(prompt_ids), len(full_ids))
    labels = [-100] * p_len + full_ids[p_len:]
    return {"input_ids": full_ids, "attention_mask": [1] * len(full_ids), "labels": labels}

ds = Dataset.from_list([tokenize_assistant_only(r) for r in TRAIN_ROWS])

def collate_fn(features):
    max_len = max(len(f["input_ids"]) for f in features)
    pad_id = tokenizer.pad_token_id
    input_ids, attn, labels = [], [], []
    for f in features:
        pad = max_len - len(f["input_ids"])
        input_ids.append(f["input_ids"] + [pad_id] * pad)
        attn.append(f["attention_mask"] + [0] * pad)
        labels.append(f["labels"] + [-100] * pad)
    return {
        "input_ids": torch.tensor(input_ids, dtype=torch.long),
        "attention_mask": torch.tensor(attn, dtype=torch.long),
        "labels": torch.tensor(labels, dtype=torch.long),
    }

args = TrainingArguments(
    output_dir=str(OUT_DIR / "ckpts"),
    num_train_epochs=4,
    per_device_train_batch_size=2,
    gradient_accumulation_steps=4,
    learning_rate=2e-4,
    lr_scheduler_type="cosine",
    warmup_ratio=0.1,
    fp16=True,
    logging_steps=4,
    save_strategy="epoch",
    save_total_limit=2,
    report_to="none",
    seed=42,
)

trainer = Trainer(model=model, args=args, train_dataset=ds, data_collator=collate_fn)
train_out = trainer.train()
train_elapsed = round(time.time() - t_start, 1)
print(f"E06_TRAIN_DONE loss={train_out.training_loss:.4f} steps={train_out.global_step} elapsed={train_elapsed}s")

model.save_pretrained(str(OUT_DIR))
tokenizer.save_pretrained(str(OUT_DIR))
(RES_DIR / "e06_train_summary.json").write_text(json.dumps({
    "init_source": init_source,
    "train_rows": len(TRAIN_ROWS),
    "eval_rows": len(EVAL_ROWS),
    "loss": round(float(train_out.training_loss), 4),
    "steps": int(train_out.global_step),
    "train_elapsed_s": train_elapsed,
    "log_history": trainer.state.log_history,
}, indent=2, ensure_ascii=False))

def run_eval(tag):
    model.eval()
    model.config.use_cache = True
    t0 = time.time()
    out = []
    for r in EVAL_ROWS:
        msgs = [{"role": "system", "content": SYS_PROMPT}, {"role": "user", "content": r["user"]}]
        prompt = tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        enc = tokenizer(prompt, return_tensors="pt").to(model.device)
        ts = time.time()
        with torch.no_grad():
            gen = model.generate(**enc, max_new_tokens=320, do_sample=False, pad_token_id=tokenizer.pad_token_id)
        raw = tokenizer.decode(gen[0][enc["input_ids"].shape[1]:], skip_special_tokens=True)
        out.append({"id": r["id"], "split": r["split"], "domain": r["domain"], "lang": r["lang"], "raw": raw, "latencyS": round(time.time() - ts, 2)})
    elapsed = round(time.time() - t0, 1)
    p = RES_DIR / f"e06_raw_{tag}.json"
    p.write_text(json.dumps({"tag": tag, "elapsedS": elapsed, "rows": out}, indent=2, ensure_ascii=False))
    print(f"E06_EVAL_DONE {tag}: {len(out)} cases, elapsed={elapsed}s")

run_eval("e06_lora_economic_v3")
with model.disable_adapter():
    run_eval("base_08b_with_prompt_e06")

arch = pathlib.Path("/content/kort-foundry-e06-export.tar.gz")
with tarfile.open(arch, "w:gz") as tar:
    tar.add(str(RES_DIR), arcname="results")
    tar.add(str(OUT_DIR), arcname="adapter")
sha = hashlib.sha256(arch.read_bytes()).hexdigest().upper()
print(f"E06_ARCHIVE_READY: {arch} ({arch.stat().st_size/1e6:.2f} MB) SHA256={sha}")
from google.colab import files
files.download(str(arch))
print("E06_DOWNLOAD_TRIGGERED")
