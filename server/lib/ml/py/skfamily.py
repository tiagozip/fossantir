import os

import numpy as np
import pandas as pd

from mlcommon import (
    ImageVectorizer,
    cached,
    MlError,
    classification_metrics,
    frame_of,
    is_numeric,
    regression_metrics,
    split_indices,
    versions,
)

SK_ESTIMATORS = {
    "RandomForestClassifier": "ensemble",
    "RandomForestRegressor": "ensemble",
    "ExtraTreesClassifier": "ensemble",
    "ExtraTreesRegressor": "ensemble",
    "GradientBoostingClassifier": "ensemble",
    "GradientBoostingRegressor": "ensemble",
    "HistGradientBoostingClassifier": "ensemble",
    "HistGradientBoostingRegressor": "ensemble",
    "AdaBoostClassifier": "ensemble",
    "AdaBoostRegressor": "ensemble",
    "LogisticRegression": "linear_model",
    "LinearRegression": "linear_model",
    "Ridge": "linear_model",
    "Lasso": "linear_model",
    "ElasticNet": "linear_model",
    "SGDClassifier": "linear_model",
    "SGDRegressor": "linear_model",
    "DecisionTreeClassifier": "tree",
    "DecisionTreeRegressor": "tree",
    "KNeighborsClassifier": "neighbors",
    "KNeighborsRegressor": "neighbors",
    "SVC": "svm",
    "SVR": "svm",
    "GaussianNB": "naive_bayes",
    "MultinomialNB": "naive_bayes",
    "ComplementNB": "naive_bayes",
    "MLPClassifier": "neural_network",
    "MLPRegressor": "neural_network",
}

DEFAULT_ESTIMATORS = {
    ("sklearn", "tabular-regression"): "RandomForestRegressor",
    ("sklearn", "tabular-classification"): "RandomForestClassifier",
    ("sklearn", "text-classification"): "LogisticRegression",
    ("sklearn", "image-classification"): "LogisticRegression",
    ("xgboost", "tabular-regression"): "XGBRegressor",
    ("xgboost", "tabular-classification"): "XGBClassifier",
    ("lightgbm", "tabular-regression"): "LGBMRegressor",
    ("lightgbm", "tabular-classification"): "LGBMClassifier",
}

DEFAULT_PARAMS = {
    "RandomForestClassifier": {"n_estimators": 60},
    "RandomForestRegressor": {"n_estimators": 60},
    "ExtraTreesClassifier": {"n_estimators": 60},
    "ExtraTreesRegressor": {"n_estimators": 60},
    "LogisticRegression": {"max_iter": 500},
    "SVC": {"probability": True},
    "XGBClassifier": {"n_estimators": 60, "max_depth": 4, "verbosity": 0, "n_jobs": 2},
    "XGBRegressor": {"n_estimators": 60, "max_depth": 4, "verbosity": 0, "n_jobs": 2},
    "LGBMClassifier": {"n_estimators": 60, "verbose": -1, "n_jobs": 2, "min_child_samples": 2},
    "LGBMRegressor": {"n_estimators": 60, "verbose": -1, "n_jobs": 2, "min_child_samples": 2},
}


def make_estimator(framework, name, params, seed):
    merged = {**DEFAULT_PARAMS.get(name, {}), **params}
    if framework == "sklearn":
        module_name = SK_ESTIMATORS.get(name)
        if module_name is None:
            raise MlError(f"the sklearn estimator {name} is not supported")
        module = __import__(f"sklearn.{module_name}", fromlist=[name])
        cls = getattr(module, name)
    elif framework == "xgboost":
        import xgboost

        if name not in ("XGBClassifier", "XGBRegressor"):
            raise MlError(f"the xgboost estimator {name} is not supported")
        cls = getattr(xgboost, name)
    elif framework == "lightgbm":
        import lightgbm

        if name not in ("LGBMClassifier", "LGBMRegressor"):
            raise MlError(f"the lightgbm estimator {name} is not supported")
        cls = getattr(lightgbm, name)
    else:
        raise MlError(f"unknown framework {framework}")
    try:
        accepted = cls().get_params()
    except Exception:
        accepted = {}
    if "random_state" in accepted and "random_state" not in merged:
        merged["random_state"] = seed
    try:
        return cls(**merged)
    except TypeError as error:
        raise MlError(f"invalid parameters for {name}: {error}")


def tabular_preprocessor(frame, features):
    from sklearn.compose import ColumnTransformer
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder

    numeric = [name for name in features if is_numeric(frame[name])]
    categorical = [name for name in features if name not in numeric]
    parts = []
    if numeric:
        parts.append(("num", SimpleImputer(strategy="median", keep_empty_features=True), numeric))
    if categorical:
        parts.append(
            (
                "cat",
                Pipeline(
                    [
                        ("fill", SimpleImputer(strategy="constant", fill_value="missing")),
                        ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
                    ]
                ),
                categorical,
            )
        )
    kinds = [{"name": n, "type": "double"} for n in numeric] + [
        {"name": n, "type": "string"} for n in categorical
    ]
    order = {name: i for i, name in enumerate(features)}
    kinds.sort(key=lambda item: order[item["name"]])
    return ColumnTransformer(parts, sparse_threshold=0.0), kinds, numeric


def coerce_features(frame, kinds):
    out = pd.DataFrame(index=frame.index)
    for item in kinds:
        name = item["name"]
        column = frame[name] if name in frame.columns else pd.Series([None] * len(frame), index=frame.index)
        if item["type"] == "double":
            out[name] = pd.to_numeric(column, errors="coerce")
        else:
            out[name] = column.map(lambda v: None if v is None or v != v else str(v))
    return out


def prepare(spec):
    task = spec["task"]
    frame = frame_of(spec["data"])
    target = spec.get("target")
    if task == "embeddings":
        text = spec["textColumn"]
        if text not in frame.columns:
            raise MlError(f"column {text} is not in the data")
        return frame, None, [text]
    if not target or target not in frame.columns:
        raise MlError(f"target column {target} is not in the data")
    if task == "tabular-regression":
        frame[target] = pd.to_numeric(frame[target], errors="coerce")
    frame = frame[frame[target].notna()].reset_index(drop=True)
    if frame.empty:
        raise MlError("no rows have a target value")
    if task == "text-classification":
        features = [spec["textColumn"]]
    elif task == "image-classification":
        features = [spec["imageColumn"]]
    else:
        features = spec.get("features") or [c for c in frame.columns if c != target]
    missing = [c for c in features if c not in frame.columns]
    if missing:
        raise MlError(f"columns {', '.join(missing)} are not in the data")
    return frame, target, features


def build_pipeline(spec, frame, features):
    from sklearn.pipeline import Pipeline

    framework = spec["framework"]
    task = spec["task"]
    name = spec.get("estimator") or DEFAULT_ESTIMATORS.get((framework, task), task)
    params = spec.get("params") or {}
    seed = spec.get("seed", 42)
    if task == "embeddings":
        from sklearn.decomposition import TruncatedSVD
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.preprocessing import Normalizer

        vectorizer = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)
        vectorizer.fit(frame[features[0]].fillna("").astype(str))
        width = len(vectorizer.vocabulary_)
        dims = int(params.get("dimensions", 16))
        dims = max(1, min(dims, width - 1, len(frame) - 1))
        steps = [
            ("tfidf", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)),
            ("svd", TruncatedSVD(n_components=dims, random_state=seed)),
            ("norm", Normalizer()),
        ]
        return Pipeline(steps), name, [{"name": features[0], "type": "string"}]
    estimator = make_estimator(framework, name, params, seed)
    if task == "text-classification":
        from sklearn.feature_extraction.text import TfidfVectorizer

        return (
            Pipeline([("tfidf", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)), ("model", estimator)]),
            name,
            [{"name": features[0], "type": "string"}],
        )
    if task == "image-classification":
        size = int(spec.get("imageSize", 16))
        return (
            Pipeline([("pixels", ImageVectorizer(size=size, mode=spec.get("imageMode", "L"))), ("model", estimator)]),
            name,
            [{"name": features[0], "type": "image"}],
        )
    pre, kinds, _ = tabular_preprocessor(frame, features)
    return Pipeline([("pre", pre), ("model", estimator)]), name, kinds


def inputs_of(frame, kinds, task):
    if task in ("text-classification", "embeddings"):
        return frame[[kinds[0]["name"]]].fillna("").astype(str).iloc[:, 0]
    if task == "image-classification":
        return frame[[kinds[0]["name"]]]
    return coerce_features(frame, kinds)


def train(spec, out_dir):
    import joblib

    task = spec["task"]
    frame, target, features = prepare(spec)
    pipeline, name, kinds = build_pipeline(spec, frame, features)
    seed = spec.get("seed", 42)
    fraction = float(spec.get("validationFraction", 0.2))
    classification = task in ("tabular-classification", "text-classification", "image-classification")
    metrics = {}
    if task == "embeddings":
        X = inputs_of(frame, kinds, task)
        pipeline.fit(X)
        vectors = pipeline.transform(X)
        schema_out = [{"name": "embedding", "type": "vector", "dimensions": int(vectors.shape[1])}]
        labels = None
        metrics = {"dimensions": float(vectors.shape[1]), "explained_variance": float(np.sum(pipeline.named_steps["svd"].explained_variance_ratio_))}
    else:
        X = inputs_of(frame, kinds, task)
        y = frame[target]
        if classification:
            y = y.map(lambda v: v.item() if isinstance(v, np.generic) else v)
            classes_count = y.nunique()
            if classes_count < 2:
                raise MlError("classification needs at least two distinct target values")
        else:
            y = y.astype(float)
        stratify = y if classification and y.value_counts().min() >= 2 else None
        train_idx, test_idx = split_indices(len(y), fraction, seed, stratify)
        encoder = None
        fit_y = y
        if classification and spec["framework"] in ("xgboost", "lightgbm"):
            from sklearn.preprocessing import LabelEncoder

            encoder = LabelEncoder().fit(y.astype(str))
            fit_y = pd.Series(encoder.transform(y.astype(str)))
        X_train, X_test = X.iloc[train_idx], X.iloc[test_idx]
        pipeline.fit(X_train, fit_y.iloc[train_idx])
        predicted = pipeline.predict(X_test)
        probabilities = pipeline.predict_proba(X_test) if classification and hasattr(pipeline, "predict_proba") else None
        if classification:
            if encoder is not None:
                predicted = encoder.inverse_transform(np.asarray(predicted).astype(int))
                actual = y.iloc[test_idx].astype(str)
                metrics = classification_metrics(actual, predicted.astype(str), probabilities, encoder.classes_)
            else:
                metrics = classification_metrics(y.iloc[test_idx], predicted, probabilities, getattr(pipeline, "classes_", None))
        else:
            metrics = regression_metrics(y.iloc[test_idx], predicted)
        pipeline.fit(X, fit_y)
        metrics["validationRows"] = float(len(test_idx))
        if classification:
            raw = list(encoder.classes_) if encoder is not None else list(pipeline.classes_)
            original = {str(v): v for v in y.tolist()}
            labels = [original.get(str(label), label) for label in raw]
            labels = [l.item() if isinstance(l, np.generic) else l for l in labels]
            schema_out = [
                {"name": "prediction", "type": "string" if any(isinstance(l, str) for l in labels) else "double"},
                {"name": "probabilities", "type": "map", "labels": labels},
            ]
        else:
            labels = None
            schema_out = [{"name": "prediction", "type": "double"}]
    joblib.dump({"pipeline": pipeline, "encoder": encoder if task != "embeddings" else None}, os.path.join(out_dir, "model.joblib"))
    required = [{**k, "required": False} for k in kinds]
    return {
        "framework": spec["framework"],
        "task": task,
        "estimator": name,
        "params": spec.get("params") or {},
        "target": target,
        "features": kinds,
        "labels": labels,
        "trainedRows": int(len(frame)),
        "metrics": metrics,
        "libraries": versions("sklearn", "xgboost", "lightgbm", "numpy", "pandas"),
        "files": ["model.joblib"],
        "schema": {"inputs": required, "outputs": schema_out},
        "entrypoint": "skfamily",
    }


def predict(manifest, directory, rows, options):
    import joblib

    bundle = cached(("sk", directory), lambda: joblib.load(os.path.join(directory, "model.joblib")))
    pipeline, encoder = bundle["pipeline"], bundle["encoder"]
    task = manifest["task"]
    kinds = manifest["features"]
    frame = pd.DataFrame(rows, columns=None) if rows else pd.DataFrame()
    for item in kinds:
        if item["name"] not in frame.columns:
            frame[item["name"]] = None
    X = inputs_of(frame, kinds, task)
    if task == "embeddings":
        return {"predictions": pipeline.transform(X).tolist()}
    raw = pipeline.predict(X)
    labels = manifest.get("labels")
    classification = labels is not None
    if classification and encoder is not None:
        predictions = [labels[int(i)] for i in raw]
    else:
        predictions = [v.item() if isinstance(v, np.generic) else v for v in raw]
    result = {"predictions": predictions}
    if classification and hasattr(pipeline, "predict_proba") and options.get("probabilities", True):
        proba = pipeline.predict_proba(X)
        result["probabilities"] = [
            {str(label): float(p) for label, p in zip(labels, row)} for row in proba
        ]
    return result
