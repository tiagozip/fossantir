import base64
import io
import json
import os

import numpy as np

from mlcommon import MlError, cached, log_epoch, classification_metrics, frame_of, split_indices, versions

DEFAULT_BASE = {
    "text-classification": "hf-internal-testing/tiny-random-bert",
    "embeddings": "hf-internal-testing/tiny-random-bert",
    "image-classification": "hf-internal-testing/tiny-random-ViTForImageClassification",
    "llm-finetune": "hf-internal-testing/tiny-random-gpt2",
}


def pil_image(value):
    from PIL import Image

    if isinstance(value, dict) and "pixels" in value:
        return Image.fromarray(np.asarray(value["pixels"], dtype=np.uint8)).convert("RGB")
    text = str(value)
    if text.startswith("data:"):
        text = text.split(",", 1)[1]
    return Image.open(io.BytesIO(base64.b64decode(text))).convert("RGB")


def chat_text(value):
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return value
        value = parsed
    if isinstance(value, list):
        return "\n".join(f"{m.get('role', 'user')}: {m.get('content', '')}" for m in value)
    return str(value)


def training_text(spec, frame):
    if spec.get("messagesColumn"):
        return [chat_text(v) for v in frame[spec["messagesColumn"]]]
    if spec.get("promptColumn") and spec.get("completionColumn"):
        return [
            f"user: {p}\nassistant: {c}"
            for p, c in zip(frame[spec["promptColumn"]], frame[spec["completionColumn"]])
        ]
    if spec.get("textColumn"):
        return [str(v) for v in frame[spec["textColumn"]]]
    raise MlError("llm-finetune needs messagesColumn, promptColumn with completionColumn, or textColumn")


def device_of(torch):
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def batches(count, size, torch):
    order = torch.randperm(count)
    for start in range(0, count, size):
        yield order[start : start + size]


def train_classifier(spec, out_dir, torch, task):
    from transformers import (
        AutoModelForImageClassification,
        AutoModelForSequenceClassification,
        AutoTokenizer,
    )

    frame = frame_of(spec["data"])
    target = spec["target"]
    if target not in frame.columns:
        raise MlError(f"target column {target} is not in the data")
    frame = frame[frame[target].notna()].reset_index(drop=True)
    params = spec.get("params") or {}
    base = spec.get("baseModel") or DEFAULT_BASE[task]
    input_column = spec["textColumn"] if task == "text-classification" else spec["imageColumn"]
    labels = sorted(frame[target].unique().tolist(), key=str)
    if len(labels) < 2:
        raise MlError("classification needs at least two distinct target values")
    lookup = {str(v): i for i, v in enumerate(labels)}
    y = np.asarray([lookup[str(v)] for v in frame[target]])
    seed = spec.get("seed", 42)
    torch.manual_seed(seed)
    id2label = {i: str(l) for i, l in enumerate(labels)}
    if task == "text-classification":
        processor = AutoTokenizer.from_pretrained(base)
        model = AutoModelForSequenceClassification.from_pretrained(
            base, num_labels=len(labels), id2label=id2label, label2id={v: k for k, v in id2label.items()}
        )
        texts = [str(v) for v in frame[input_column]]
        max_length = int(params.get("maxLength", 64))

        def encode(indices):
            return processor([texts[i] for i in indices], padding=True, truncation=True, max_length=max_length, return_tensors="pt")
    else:
        from transformers import AutoImageProcessor

        processor = AutoImageProcessor.from_pretrained(base)
        model = AutoModelForImageClassification.from_pretrained(
            base, num_labels=len(labels), id2label=id2label, label2id={v: k for k, v in id2label.items()}, ignore_mismatched_sizes=True
        )
        images = [pil_image(v) for v in frame[input_column]]

        def encode(indices):
            return processor([images[i] for i in indices], return_tensors="pt")

    stratify = y if np.bincount(y).min() >= 2 else None
    train_idx, test_idx = split_indices(len(y), float(spec.get("validationFraction", 0.2)), seed, stratify)
    device = device_of(torch)
    model.to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=float(params.get("learningRate", 5e-4)))
    epochs = int(params.get("epochs", 3))
    size = int(params.get("batchSize", 8))
    model.train()
    for epoch in range(epochs):
        total = 0.0
        seen = 0
        for chosen in batches(len(train_idx), size, torch):
            rows = [int(train_idx[i]) for i in chosen.tolist()]
            batch = encode(rows).to(device)
            out = model(**batch, labels=torch.tensor(y[rows], device=device))
            optimizer.zero_grad()
            out.loss.backward()
            optimizer.step()
            total += float(out.loss) * len(rows)
            seen += len(rows)
        log_epoch(epoch + 1, loss=total / max(seen, 1))
    model.eval()
    picked = []
    with torch.no_grad():
        for start in range(0, len(test_idx), size):
            rows = [int(i) for i in test_idx[start : start + size]]
            logits = model(**encode(rows).to(device)).logits
            picked += [labels[i] for i in logits.argmax(dim=-1).tolist()]
    metrics = classification_metrics([labels[i] for i in y[test_idx]], picked)
    metrics["validationRows"] = float(len(test_idx))
    model.save_pretrained(os.path.join(out_dir, "model"))
    processor.save_pretrained(os.path.join(out_dir, "model"))
    kind = "string" if task == "text-classification" else "image"
    return {
        "labels": labels,
        "metrics": metrics,
        "features": [{"name": input_column, "type": kind}],
        "target": target,
        "trainedRows": int(len(frame)),
        "outputs": [
            {"name": "prediction", "type": "string" if any(isinstance(l, str) for l in labels) else "double"},
            {"name": "probabilities", "type": "map", "labels": labels},
        ],
    }


def train_embeddings(spec, out_dir, torch):
    from transformers import AutoModel, AutoTokenizer

    base = spec.get("baseModel") or DEFAULT_BASE["embeddings"]
    tokenizer = AutoTokenizer.from_pretrained(base)
    model = AutoModel.from_pretrained(base)
    column = spec["textColumn"]
    frame = frame_of(spec["data"])
    sample = [str(v) for v in frame[column].head(8)]
    model.eval()
    with torch.no_grad():
        batch = tokenizer(sample or ["probe"], padding=True, truncation=True, max_length=64, return_tensors="pt")
        width = int(model(**batch).last_hidden_state.shape[-1])
    model.save_pretrained(os.path.join(out_dir, "model"))
    tokenizer.save_pretrained(os.path.join(out_dir, "model"))
    return {
        "labels": None,
        "metrics": {"dimensions": float(width)},
        "features": [{"name": column, "type": "string"}],
        "target": None,
        "trainedRows": int(len(frame)),
        "outputs": [{"name": "embedding", "type": "vector", "dimensions": width}],
    }


def train_llm(spec, out_dir, torch):
    from transformers import AutoModelForCausalLM, AutoTokenizer

    frame = frame_of(spec["data"])
    params = spec.get("params") or {}
    base = spec.get("baseModel") or DEFAULT_BASE["llm-finetune"]
    seed = spec.get("seed", 42)
    torch.manual_seed(seed)
    tokenizer = AutoTokenizer.from_pretrained(base)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    model = AutoModelForCausalLM.from_pretrained(base)
    lora = params.get("lora")
    if lora:
        from peft import LoraConfig, get_peft_model

        config = lora if isinstance(lora, dict) else {}
        model = get_peft_model(
            model,
            LoraConfig(
                r=int(config.get("r", 8)),
                lora_alpha=int(config.get("alpha", 16)),
                target_modules=config.get("targetModules", "all-linear"),
                task_type="CAUSAL_LM",
            ),
        )
    device = device_of(torch)
    model.to(device)
    texts = training_text(spec, frame)
    optimizer = torch.optim.AdamW(model.parameters(), lr=float(params.get("learningRate", 5e-4)))
    epochs = int(params.get("epochs", 1))
    size = int(params.get("batchSize", 4))
    max_steps = int(params.get("maxSteps", 1000000))
    max_length = int(params.get("maxLength", 128))
    model.train()
    step = 0
    first = None
    last = None
    for _ in range(epochs):
        for chosen in batches(len(texts), size, torch):
            batch = tokenizer([texts[int(i)] for i in chosen.tolist()], padding=True, truncation=True, max_length=max_length, return_tensors="pt").to(device)
            labels = batch["input_ids"].clone()
            labels[batch["attention_mask"] == 0] = -100
            out = model(**batch, labels=labels)
            optimizer.zero_grad()
            out.loss.backward()
            optimizer.step()
            first = float(out.loss) if first is None else first
            last = float(out.loss)
            step += 1
            log_epoch(step, loss=last)
            if step >= max_steps:
                break
        if step >= max_steps:
            break
    if lora:
        model = model.merge_and_unload()
    model.eval()
    model.save_pretrained(os.path.join(out_dir, "model"))
    tokenizer.save_pretrained(os.path.join(out_dir, "model"))
    return {
        "labels": None,
        "metrics": {"first_loss": first or 0.0, "final_loss": last or 0.0, "steps": float(step)},
        "features": [{"name": "prompt", "type": "string"}],
        "target": None,
        "trainedRows": int(len(frame)),
        "outputs": [{"name": "completion", "type": "string"}],
    }


def train(spec, out_dir):
    import torch

    torch.set_num_threads(2)
    task = spec["task"]
    if task in ("text-classification", "image-classification"):
        result = train_classifier(spec, out_dir, torch, task)
    elif task == "embeddings":
        result = train_embeddings(spec, out_dir, torch)
    elif task == "llm-finetune":
        result = train_llm(spec, out_dir, torch)
    else:
        raise MlError(f"the transformers framework does not support {task}")
    return {
        "framework": "transformers",
        "task": task,
        "estimator": spec.get("baseModel") or DEFAULT_BASE[task],
        "params": spec.get("params") or {},
        "target": result["target"],
        "features": result["features"],
        "labels": result["labels"],
        "trainedRows": result["trainedRows"],
        "metrics": result["metrics"],
        "libraries": versions("torch", "transformers", "peft", "numpy"),
        "device": device_of(torch).type,
        "schema": {"inputs": [{**k, "required": True} for k in result["features"]], "outputs": result["outputs"]},
        "entrypoint": "hffamily",
    }


def predict(manifest, directory, rows, options):
    import torch

    from transformers import (
        AutoModel,
        AutoModelForCausalLM,
        AutoModelForImageClassification,
        AutoModelForSequenceClassification,
        AutoTokenizer,
    )

    device = device_of(torch) if manifest.get("servingGpu") else torch.device("cpu")
    task = manifest["task"]
    path = os.path.join(directory, "model")
    name = manifest["features"][0]["name"]
    values = [row.get(name) if isinstance(row, dict) else row for row in rows]
    if task == "text-classification" or task == "image-classification":
        text = task == "text-classification"
        def load():
            if text:
                proc = AutoTokenizer.from_pretrained(path)
            else:
                from transformers import AutoImageProcessor

                proc = AutoImageProcessor.from_pretrained(path)
            net = (AutoModelForSequenceClassification if text else AutoModelForImageClassification).from_pretrained(path)
            net.to(device)
            net.eval()
            return proc, net

        processor, model = cached(("hf", path), load)
        labels = manifest["labels"]
        with torch.no_grad():
            if text:
                batch = processor([str(v) for v in values], padding=True, truncation=True, max_length=int(manifest["params"].get("maxLength", 64)), return_tensors="pt").to(device)
            else:
                batch = processor([pil_image(v) for v in values], return_tensors="pt").to(device)
            proba = torch.softmax(model(**batch).logits, dim=-1).cpu().numpy()
        result = {"predictions": [labels[i] for i in proba.argmax(axis=1)]}
        if options.get("probabilities", True):
            result["probabilities"] = [{str(l): float(p) for l, p in zip(labels, row)} for row in proba]
        return result
    if task == "embeddings":
        def load():
            tok = AutoTokenizer.from_pretrained(path)
            net = AutoModel.from_pretrained(path)
            net.to(device)
            net.eval()
            return tok, net

        tokenizer, model = cached(("hf", path), load)
        with torch.no_grad():
            batch = tokenizer([str(v) for v in values], padding=True, truncation=True, max_length=64, return_tensors="pt").to(device)
            hidden = model(**batch).last_hidden_state
            mask = batch["attention_mask"].unsqueeze(-1).to(hidden.dtype)
            pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1)
            pooled = torch.nn.functional.normalize(pooled, dim=-1)
        return {"predictions": pooled.cpu().tolist()}
    if task == "llm-finetune":
        def load():
            tok = AutoTokenizer.from_pretrained(path)
            if tok.pad_token is None:
                tok.pad_token = tok.eos_token
            net = AutoModelForCausalLM.from_pretrained(path)
            net.to(device)
            net.eval()
            return tok, net

        tokenizer, model = cached(("hf", path), load)
        limit = int(options.get("maxNewTokens", 24))
        completions = []
        for value in values:
            prompt = chat_text(value)
            batch = tokenizer(prompt, return_tensors="pt").to(device)
            with torch.no_grad():
                out = model.generate(**batch, max_new_tokens=limit, do_sample=False, pad_token_id=tokenizer.pad_token_id)
            completions.append(tokenizer.decode(out[0][batch["input_ids"].shape[1] :], skip_special_tokens=True))
        return {"predictions": completions}
    raise MlError(f"unsupported task {task}")
