export const frameworks = [
	"sklearn",
	"xgboost",
	"lightgbm",
	"pytorch",
	"transformers",
	"custom",
] as const;

export const tasks = [
	"tabular-regression",
	"tabular-classification",
	"text-classification",
	"embeddings",
	"image-classification",
	"llm-finetune",
] as const;

export type MlFramework = (typeof frameworks)[number];
export type MlTask = (typeof tasks)[number];

export const isFramework = (value: unknown): value is MlFramework =>
	frameworks.includes(value as MlFramework);

export const isTask = (value: unknown): value is MlTask =>
	tasks.includes(value as MlTask);

export type MlTrainingSpec = {
	framework: MlFramework;
	task: MlTask;
	estimator?: string;
	params?: Record<string, unknown>;
	target?: string;
	features?: string[];
	textColumn?: string;
	imageColumn?: string;
	imageSize?: number;
	imageMode?: "L" | "RGB";
	baseModel?: string;
	messagesColumn?: string;
	promptColumn?: string;
	completionColumn?: string;
	adapterSource?: string;
	packages?: string[];
	seed?: number;
	gpu?: boolean;
	servingGpu?: boolean;
	validationFraction?: number;
	inputs?: FieldSpec[];
	outputs?: FieldSpec[];
};

export type FieldSpec = {
	name: string;
	type: string;
	required?: boolean;
	labels?: unknown[];
	dimensions?: number;
};

export type ModelSchema = { inputs: FieldSpec[]; outputs: FieldSpec[] };

export type ModelManifest = {
	framework: MlFramework;
	task: MlTask;
	estimator: string;
	params: Record<string, unknown>;
	target: string | null;
	features: FieldSpec[];
	labels: unknown[] | null;
	trainedRows: number;
	metrics: Record<string, number>;
	libraries: Record<string, string>;
	files: string[];
	schema: ModelSchema;
	entrypoint: string;
	packages?: string[];
	servingGpu?: boolean;
	history?: { step: number; metrics: Record<string, number> }[];
	device?: string;
	extra?: Record<string, unknown>;
};

export type ArtifactRef = { datasetRid: string; transactionRid: string };

export type AdapterRef = {
	framework: MlFramework;
	task: MlTask;
	artifact: ArtifactRef;
	manifest: ModelManifest;
};

export type PredictOptions = {
	probabilities?: boolean;
	maxNewTokens?: number;
};

export type PredictResult = {
	predictions: unknown[];
	probabilities?: Record<string, number>[];
};

export type TrainingData = { columns: string[]; rows: unknown[][] };
