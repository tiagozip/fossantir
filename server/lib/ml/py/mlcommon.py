import base64
import io
import json
import sys

import numpy as np
import pandas as pd


class MlError(Exception):
    pass


HISTORY = []


def log_epoch(step, **metrics):
    HISTORY.append({"step": int(step), "metrics": {k: float(v) for k, v in metrics.items() if v is not None}})


def jsonable(value):
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(v) for v in value]
    if isinstance(value, np.ndarray):
        return jsonable(value.tolist())
    if isinstance(value, np.generic):
        return jsonable(value.item())
    if isinstance(value, float) and (value != value or value in (float("inf"), float("-inf"))):
        return None
    return value


def frame_of(data):
    return pd.DataFrame(data["rows"], columns=data["columns"])


def is_numeric(series):
    values = series.dropna()
    if values.empty:
        return False
    if values.map(lambda v: isinstance(v, bool)).any():
        return False
    return bool(pd.to_numeric(values, errors="coerce").notna().all())


def split_indices(count, fraction, seed, stratify=None):
    from sklearn.model_selection import train_test_split

    if count < 10:
        everything = np.arange(count)
        return everything, everything
    try:
        return train_test_split(
            np.arange(count), test_size=fraction, random_state=seed, stratify=stratify
        )
    except ValueError:
        return train_test_split(np.arange(count), test_size=fraction, random_state=seed)


def classification_metrics(actual, predicted, probabilities=None, classes=None):
    from sklearn.metrics import accuracy_score, f1_score, log_loss, precision_score, recall_score

    metrics = {
        "accuracy": float(accuracy_score(actual, predicted)),
        "f1_macro": float(f1_score(actual, predicted, average="macro", zero_division=0)),
        "precision_macro": float(
            precision_score(actual, predicted, average="macro", zero_division=0)
        ),
        "recall_macro": float(recall_score(actual, predicted, average="macro", zero_division=0)),
    }
    if probabilities is not None and classes is not None:
        try:
            metrics["log_loss"] = float(log_loss(actual, probabilities, labels=list(classes)))
        except ValueError:
            pass
    return metrics


def regression_metrics(actual, predicted):
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

    actual = np.asarray(actual, dtype=float)
    predicted = np.asarray(predicted, dtype=float)
    return {
        "rmse": float(np.sqrt(mean_squared_error(actual, predicted))),
        "mae": float(mean_absolute_error(actual, predicted)),
        "r2": float(r2_score(actual, predicted)) if len(actual) > 1 else 0.0,
    }


def decode_image(value, size, mode):
    from PIL import Image

    if isinstance(value, dict) and "pixels" in value:
        image = Image.fromarray(np.asarray(value["pixels"], dtype=np.uint8))
    else:
        text = str(value)
        if text.startswith("data:"):
            text = text.split(",", 1)[1]
        image = Image.open(io.BytesIO(base64.b64decode(text)))
    return np.asarray(image.convert(mode).resize((size, size)), dtype=np.float32) / 255.0


class ImageVectorizer:
    def __init__(self, size=16, mode="L"):
        self.size = size
        self.mode = mode

    def fit(self, X, y=None):
        return self

    def transform(self, X):
        values = X.iloc[:, 0] if hasattr(X, "iloc") else X
        return np.stack([decode_image(v, self.size, self.mode).reshape(-1) for v in values])

    def fit_transform(self, X, y=None):
        return self.transform(X)

    def get_params(self, deep=True):
        return {"size": self.size, "mode": self.mode}

    def set_params(self, **params):
        for key, value in params.items():
            setattr(self, key, value)
        return self


def write_json(path, value):
    with open(path, "w") as handle:
        json.dump(jsonable(value), handle)


def read_json(path):
    with open(path) as handle:
        return json.load(handle)


def versions(*names):
    found = {}
    for name in names:
        module = sys.modules.get(name)
        if module is not None:
            found[name] = getattr(module, "__version__", "unknown")
    return found


_CACHE = {}


def cached(key, loader):
    if key not in _CACHE:
        _CACHE[key] = loader()
    return _CACHE[key]
