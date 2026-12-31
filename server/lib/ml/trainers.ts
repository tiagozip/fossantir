import type { MlFramework, MlTask } from "./types";

type DatasetColumn = {
	name: string;
	isTarget?: boolean;
	allowMultiple: boolean;
	optional: boolean;
	supportedTypes: { type: "grouped"; grouped: string }[];
};

export type PythonTrainerSpec = {
	framework: MlFramework;
	task: MlTask;
	estimator?: string;
	baseModel?: string;
};

const sklearnRegressors = [
	"RandomForestRegressor",
	"ExtraTreesRegressor",
	"GradientBoostingRegressor",
	"HistGradientBoostingRegressor",
	"Ridge",
	"Lasso",
	"ElasticNet",
	"LinearRegression",
	"DecisionTreeRegressor",
	"KNeighborsRegressor",
	"SVR",
	"MLPRegressor",
];

const sklearnClassifiers = [
	"RandomForestClassifier",
	"ExtraTreesClassifier",
	"GradientBoostingClassifier",
	"HistGradientBoostingClassifier",
	"LogisticRegression",
	"DecisionTreeClassifier",
	"KNeighborsClassifier",
	"SVC",
	"GaussianNB",
	"MLPClassifier",
];

const textClassifiers = [
	"LogisticRegression",
	"MultinomialNB",
	"ComplementNB",
	"SGDClassifier",
	"RandomForestClassifier",
];

const column = (
	name: string,
	supported: string,
	extra: Partial<DatasetColumn> = {},
): DatasetColumn => ({
	name,
	allowMultiple: false,
	optional: false,
	supportedTypes: [{ type: "grouped", grouped: supported }],
	...extra,
});

const columnSpecs = (task: MlTask): Record<string, DatasetColumn> => {
	switch (task) {
		case "tabular-regression":
			return {
				target_column: column("Target column", "NUMERIC", { isTarget: true }),
				feature_columns: column("Feature columns", "ANY", {
					allowMultiple: true,
					optional: true,
				}),
			};
		case "tabular-classification":
			return {
				target_column: column("Target column", "ANY", { isTarget: true }),
				feature_columns: column("Feature columns", "ANY", {
					allowMultiple: true,
					optional: true,
				}),
			};
		case "text-classification":
			return {
				text_column: column("Text column", "STRING"),
				target_column: column("Label column", "ANY", { isTarget: true }),
			};
		case "embeddings":
			return { text_column: column("Text column", "STRING") };
		case "image-classification":
			return {
				image_column: column("Image column (base64)", "STRING"),
				target_column: column("Label column", "ANY", { isTarget: true }),
			};
		case "llm-finetune":
			return {
				messages: column("Messages column", "STRING", { optional: true }),
				prompt_column: column("Prompt column", "STRING", { optional: true }),
				completion_column: column("Completion column", "STRING", {
					optional: true,
				}),
				text_column: column("Text column", "STRING", { optional: true }),
			};
	}
};

const estimatorsOf = (spec: PythonTrainerSpec): string[] | undefined => {
	if (spec.framework === "sklearn") {
		if (spec.task === "tabular-regression") return sklearnRegressors;
		if (spec.task === "tabular-classification") return sklearnClassifiers;
		if (spec.task === "text-classification") return textClassifiers;
		if (spec.task === "image-classification")
			return ["LogisticRegression", "RandomForestClassifier", "SVC", "KNeighborsClassifier"];
		return undefined;
	}
	if (spec.framework === "xgboost")
		return [spec.task === "tabular-regression" ? "XGBRegressor" : "XGBClassifier"];
	if (spec.framework === "lightgbm")
		return [spec.task === "tabular-regression" ? "LGBMRegressor" : "LGBMClassifier"];
	return undefined;
};

const customConfigSchema = (spec: PythonTrainerSpec) => {
	const estimators = estimatorsOf(spec);
	return {
		$schema: "https://json-schema.org/draft/2020-12/schema",
		title: `${spec.framework}-${spec.task}-config`,
		type: "object",
		additionalProperties: false,
		properties: {
			...(estimators
				? { estimator: { title: "Estimator", type: "string", enum: estimators, default: estimators[0] } }
				: {}),
			...(spec.framework === "transformers"
				? {
						baseModel: {
							title: "Base model",
							type: "string",
							description: "A Hugging Face model id used as the starting point.",
						},
					}
				: {}),
			params: {
				title: "Estimator parameters",
				type: "object",
				description: "Keyword arguments passed to the estimator or the training loop.",
				additionalProperties: true,
			},
			seed: { title: "Seed", type: "integer", default: 42, minimum: 0 },
			validationFraction: {
				title: "Validation fraction",
				type: "number",
				default: 0.2,
				exclusiveMinimum: 0,
				exclusiveMaximum: 1,
			},
		},
	};
};

const inputsOf = (task: MlTask) => ({
	input_df: {
		name: "Training dataset",
		description: "Input dataset for training. 20% is held out for validation.",
		optional: false,
		type: {
			type: "dataset",
			dataset: { role: "TRAINING", columnsTypeSpecs: columnSpecs(task) },
		},
	},
});

export type MlTrainerView = {
	id: string;
	trainerId: string;
	version: string;
	name: string;
	displayName: string;
	description: string;
	experimental: boolean;
	type: string;
	inputs: ReturnType<typeof inputsOf>;
	outputs: Record<string, unknown>;
	customConfigSchema: ReturnType<typeof customConfigSchema>;
	python: PythonTrainerSpec;
};

const define = (
	slug: string,
	name: string,
	description: string,
	spec: PythonTrainerSpec,
): MlTrainerView => {
	const id = `ri.models..trainer.${slug}`;
	return {
		id,
		trainerId: id,
		version: "1.0.0",
		name,
		displayName: name,
		description,
		experimental: false,
		type: spec.task === "llm-finetune" ? "LLM_FINETUNING" : "GENERIC",
		inputs: inputsOf(spec.task),
		outputs: {
			model: {
				name: "Output model",
				description: "Trained model with a model adapter",
				optional: false,
				type: { type: "model", model: { modelApiAliases: [] } },
			},
		},
		customConfigSchema: customConfigSchema(spec),
		python: spec,
	};
};

export const mlTrainers: MlTrainerView[] = [
	define("sklearn-tabular-regression", "scikit-learn regression", "Regression with a scikit-learn estimator", { framework: "sklearn", task: "tabular-regression" }),
	define("sklearn-tabular-classification", "scikit-learn classification", "Classification with a scikit-learn estimator", { framework: "sklearn", task: "tabular-classification" }),
	define("xgboost-tabular-regression", "XGBoost regression", "Gradient boosted trees with XGBoost", { framework: "xgboost", task: "tabular-regression" }),
	define("xgboost-tabular-classification", "XGBoost classification", "Gradient boosted trees with XGBoost", { framework: "xgboost", task: "tabular-classification" }),
	define("lightgbm-tabular-regression", "LightGBM regression", "Gradient boosted trees with LightGBM", { framework: "lightgbm", task: "tabular-regression" }),
	define("lightgbm-tabular-classification", "LightGBM classification", "Gradient boosted trees with LightGBM", { framework: "lightgbm", task: "tabular-classification" }),
	define("pytorch-tabular-regression", "PyTorch regression", "A small multilayer perceptron trained with PyTorch", { framework: "pytorch", task: "tabular-regression" }),
	define("pytorch-tabular-classification", "PyTorch classification", "A small multilayer perceptron trained with PyTorch", { framework: "pytorch", task: "tabular-classification" }),
	define("sklearn-text-classification", "Text classification (TF-IDF)", "TF-IDF features with a linear classifier", { framework: "sklearn", task: "text-classification" }),
	define("hf-text-classification", "Text classification (transformers)", "Fine-tunes a transformers sequence classifier", { framework: "transformers", task: "text-classification" }),
	define("sklearn-embeddings", "Text embeddings (LSA)", "Latent semantic analysis embeddings", { framework: "sklearn", task: "embeddings" }),
	define("hf-embeddings", "Text embeddings (transformers)", "Mean pooled transformer embeddings", { framework: "transformers", task: "embeddings" }),
	define("sklearn-image-classification", "Image classification (pixels)", "Downsampled pixels with a scikit-learn classifier", { framework: "sklearn", task: "image-classification" }),
	define("pytorch-image-classification", "Image classification (CNN)", "A tiny convolutional network trained with PyTorch", { framework: "pytorch", task: "image-classification" }),
	define("hf-image-classification", "Image classification (transformers)", "Fine-tunes a transformers image classifier", { framework: "transformers", task: "image-classification" }),
	define("hf-lm-finetuning", "Language model fine-tuning (transformers)", "Supervised fine-tuning with optional LoRA", { framework: "transformers", task: "llm-finetune" }),
];

export const mlTrainerById = (id: string) =>
	mlTrainers.find((item) => item.id === id);

const presets = {
	title: "Training presets",
	default: "medium_quality",
	enum: ["best_quality", "medium_quality"],
};

const autogluon = (
	slug: string,
	name: string,
	description: string,
	type: string,
	task: MlTask,
	metrics: string[],
) => {
	const id = `ri.models..trainer.${slug}`;
	return {
		id,
		trainerId: id,
		version: "0.388.0",
		name,
		displayName: name,
		description,
		experimental: false,
		type,
		inputs: {
			...inputsOf(task),
			test_df: {
				name: "Test dataset",
				description:
					"Input dataset for testing. Used for evaluating the best model only.",
				optional: true,
				type: {
					type: "dataset",
					dataset: { role: "TEST", columnsTypeSpecs: {} },
				},
			},
		},
		outputs: {
			model: {
				name: "Output model",
				optional: false,
				type: { type: "model", model: { modelApiAliases: [] } },
			},
		},
		customConfigSchema: {
			$schema: "https://json-schema.org/draft/2020-12/schema",
			title: `${name} config`,
			type: "object",
			additionalProperties: false,
			properties: {
				eval_metric: {
					title: "Evaluation metric",
					default: metrics[0],
					enum: metrics,
				},
				presets,
				refit_full: {
					title: "Refit on full data",
					description:
						"After evaluation, refit the best model on the combined training and test data.",
					type: "boolean",
					default: false,
				},
			},
		},
	};
};

export const autogluonTrainers = [
	autogluon(
		"autogluon_tabular_regression",
		"AutoGluon Tabular Regression Trainer",
		"Regression with AutoGluon TabularPredictor",
		"TABULAR_REGRESSION",
		"tabular-regression",
		["mean_squared_error", "root_mean_squared_error"],
	),
	autogluon(
		"autogluon_tabular_classification",
		"AutoGluon Tabular Classification Trainer",
		"Classification with AutoGluon TabularPredictor",
		"TABULAR_CLASSIFICATION",
		"tabular-classification",
		["accuracy", "f1_macro"],
	),
	autogluon(
		"autogluon_timeseries",
		"AutoGluon Time Series Trainer",
		"Forecasting with AutoGluon TimeSeriesPredictor",
		"TIME_SERIES",
		"tabular-regression",
		["MASE", "RMSE"],
	),
];
