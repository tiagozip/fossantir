import os

import numpy as np
import pandas as pd

import skfamily
from mlcommon import (
    ImageVectorizer,
    cached,
    MlError,
    classification_metrics,
    log_epoch,
    regression_metrics,
    split_indices,
    versions,
)


def network(torch, kind, width, hidden, outputs, size=None, channels=1):
    nn = torch.nn
    if kind == "cnn":
        side = size // 4
        return nn.Sequential(
            nn.Conv2d(channels, 8, 3, padding=1),
            nn.ReLU(),
            nn.MaxPool2d(2),
            nn.Conv2d(8, 16, 3, padding=1),
            nn.ReLU(),
            nn.MaxPool2d(2),
            nn.Flatten(),
            nn.Linear(16 * side * side, outputs),
        )
    layers = []
    previous = width
    for units in hidden:
        layers += [nn.Linear(previous, units), nn.ReLU()]
        previous = units
    layers.append(nn.Linear(previous, outputs))
    return nn.Sequential(*layers)


def features_of(spec, frame, features):
    task = spec["task"]
    if task == "image-classification":
        size = int(spec.get("imageSize", 16))
        mode = spec.get("imageMode", "L")
        vec = ImageVectorizer(size=size, mode=mode)
        kinds = [{"name": features[0], "type": "image"}]
        return vec, kinds
    pre, kinds, _ = skfamily.tabular_preprocessor(frame, features)
    return pre, kinds


def reshape(array, kind, size, channels):
    if kind != "cnn":
        return array
    return array.reshape(-1, size, size, channels).transpose(0, 3, 1, 2)


def device_of(torch):
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def fit_loop(torch, model, X, y, classification, params, seed):
    torch.manual_seed(seed)
    device = device_of(torch)
    model.to(device)
    epochs = int(params.get("epochs", 80))
    batch = int(params.get("batchSize", 32))
    optimizer = torch.optim.Adam(model.parameters(), lr=float(params.get("learningRate", 0.01)))
    loss_fn = torch.nn.CrossEntropyLoss() if classification else torch.nn.MSELoss()
    X = torch.tensor(X, dtype=torch.float32, device=device)
    y = torch.tensor(y, dtype=torch.long if classification else torch.float32, device=device)
    count = X.shape[0]
    model.train()
    for epoch in range(epochs):
        order = torch.randperm(count).to(device)
        total = 0.0
        for start in range(0, count, batch):
            index = order[start : start + batch]
            optimizer.zero_grad()
            output = model(X[index])
            loss = loss_fn(output, y[index]) if classification else loss_fn(output.squeeze(-1), y[index])
            loss.backward()
            optimizer.step()
            total += float(loss) * len(index)
        log_epoch(epoch + 1, loss=total / max(count, 1))
    model.eval()


def forward(torch, model, X, device=None):
    device = device or torch.device("cpu")
    model.to(device)
    with torch.no_grad():
        return model(torch.tensor(X, dtype=torch.float32, device=device)).cpu().numpy()


def train(spec, out_dir):
    import joblib
    import torch

    torch.set_num_threads(2)
    task = spec["task"]
    if task not in ("tabular-regression", "tabular-classification", "image-classification"):
        raise MlError(f"the pytorch framework does not support {task}")
    frame, target, features = skfamily.prepare(spec)
    pre, kinds = features_of(spec, frame, features)
    params = spec.get("params") or {}
    seed = spec.get("seed", 42)
    classification = task != "tabular-regression"
    kind = "cnn" if task == "image-classification" else "mlp"
    size = int(spec.get("imageSize", 16))
    channels = 3 if spec.get("imageMode", "L") == "RGB" else 1
    if task == "image-classification":
        X_all = pre.transform(frame[[features[0]]])
    else:
        X_all = skfamily.inputs_of(frame, kinds, task)
        pre.fit(X_all)
        X_all = pre.transform(X_all)
    X_all = np.asarray(X_all, dtype=np.float32)
    y = frame[target]
    labels = None
    if classification:
        labels = sorted(y.unique().tolist(), key=str)
        lookup = {str(v): i for i, v in enumerate(labels)}
        y_all = np.asarray([lookup[str(v)] for v in y])
        if len(labels) < 2:
            raise MlError("classification needs at least two distinct target values")
    else:
        y_all = y.astype(float).to_numpy()
    fraction = float(spec.get("validationFraction", 0.2))
    stratify = y_all if classification and np.bincount(y_all).min() >= 2 else None
    train_idx, test_idx = split_indices(len(y_all), fraction, seed, stratify)
    hidden = [int(h) for h in params.get("hidden", [32, 16])]
    outputs = len(labels) if classification else 1
    width = X_all.shape[1]

    def build():
        return network(torch, kind, width, hidden, outputs, size, channels)

    model = build()
    fit_loop(torch, model, reshape(X_all[train_idx], kind, size, channels), y_all[train_idx], classification, params, seed)
    raw = forward(torch, model, reshape(X_all[test_idx], kind, size, channels), device_of(torch))
    if classification:
        exp = np.exp(raw - raw.max(axis=1, keepdims=True))
        proba = exp / exp.sum(axis=1, keepdims=True)
        picked = [labels[i] for i in proba.argmax(axis=1)]
        actual = [labels[i] for i in y_all[test_idx]]
        metrics = classification_metrics(actual, picked)
    else:
        metrics = regression_metrics(y_all[test_idx], raw.squeeze(-1))
    metrics["validationRows"] = float(len(test_idx))
    final = build()
    fit_loop(torch, final, reshape(X_all, kind, size, channels), y_all, classification, params, seed)
    torch.save({k: v.cpu() for k, v in final.state_dict().items()}, os.path.join(out_dir, "weights.pt"))
    joblib.dump(pre, os.path.join(out_dir, "preprocess.joblib"))
    config = {"kind": kind, "width": width, "hidden": hidden, "outputs": outputs, "size": size, "channels": channels}
    schema_out = (
        [
            {"name": "prediction", "type": "string" if any(isinstance(l, str) for l in labels) else "double"},
            {"name": "probabilities", "type": "map", "labels": labels},
        ]
        if classification
        else [{"name": "prediction", "type": "double"}]
    )
    return {
        "framework": "pytorch",
        "task": task,
        "estimator": "MLP" if kind == "mlp" else "TinyCNN",
        "params": params,
        "target": target,
        "features": kinds,
        "labels": labels,
        "trainedRows": int(len(frame)),
        "metrics": metrics,
        "libraries": versions("torch", "numpy", "pandas", "sklearn"),
        "files": ["weights.pt", "preprocess.joblib"],
        "schema": {"inputs": [{**k, "required": False} for k in kinds], "outputs": schema_out},
        "network": config,
        "device": device_of(torch).type,
        "entrypoint": "torchfamily",
    }


def predict(manifest, directory, rows, options):
    import joblib
    import torch

    config = manifest["network"]
    def load():
        loaded_pre = joblib.load(os.path.join(directory, "preprocess.joblib"))
        net = network(torch, config["kind"], config["width"], config["hidden"], config["outputs"], config["size"], config["channels"])
        net.load_state_dict(torch.load(os.path.join(directory, "weights.pt"), weights_only=True, map_location="cpu"))
        net.eval()
        return loaded_pre, net

    pre, model = cached(("torch", directory), load)
    kinds = manifest["features"]
    frame = pd.DataFrame(rows)
    for item in kinds:
        if item["name"] not in frame.columns:
            frame[item["name"]] = None
    if manifest["task"] == "image-classification":
        X = pre.transform(frame[[kinds[0]["name"]]])
    else:
        X = pre.transform(skfamily.inputs_of(frame, kinds, manifest["task"]))
    device = device_of(torch) if manifest.get("servingGpu") else torch.device("cpu")
    raw = forward(torch, model, reshape(np.asarray(X, dtype=np.float32), config["kind"], config["size"], config["channels"]), device)
    labels = manifest.get("labels")
    if labels is None:
        return {"predictions": [float(v) for v in raw.squeeze(-1)]}
    exp = np.exp(raw - raw.max(axis=1, keepdims=True))
    proba = exp / exp.sum(axis=1, keepdims=True)
    result = {"predictions": [labels[i] for i in proba.argmax(axis=1)]}
    if options.get("probabilities", True):
        result["probabilities"] = [{str(l): float(p) for l, p in zip(labels, row)} for row in proba]
    return result
