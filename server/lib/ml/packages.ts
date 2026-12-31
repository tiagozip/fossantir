import type { MlFramework, MlTask } from "./types";

const PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*(\[[A-Za-z0-9,_-]+\])?(==[0-9A-Za-z.+!-]+)?$/;

export const validPackage = (name: unknown): name is string =>
	typeof name === "string" && name.length <= 80 && PACKAGE_NAME.test(name);

export const packagesFor = (spec: {
	framework: MlFramework;
	task: MlTask;
	packages?: string[];
}) => {
	const imaging = spec.task === "image-classification" ? ["pillow"] : [];
	switch (spec.framework) {
		case "sklearn":
			return ["scikit-learn", "pandas", "numpy", ...imaging];
		case "xgboost":
			return ["xgboost", "scikit-learn", "pandas", "numpy"];
		case "lightgbm":
			return ["lightgbm", "scikit-learn", "pandas", "numpy"];
		case "pytorch":
			return ["torch", "scikit-learn", "pandas", "numpy", ...imaging];
		case "transformers":
			return [
				"torch",
				"transformers",
				"scikit-learn",
				"numpy",
				"pandas",
				...imaging,
				...(spec.task === "llm-finetune" ? ["peft"] : []),
			];
		case "custom":
			return ["numpy", "pandas", ...(spec.packages ?? [])];
	}
};

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

export const remoteCommand = (packages: string[], run: string) => {
	const list = packages
		.map((name) => (name === "torch" ? "$TORCH" : shellQuote(name)))
		.join(" ");
	const pick = `TORCH=torch; python3 -c 'import torch' >/dev/null 2>&1 && TORCH=`;
	return `${pick}; if command -v uv >/dev/null 2>&1; then uv venv -q --system-site-packages .venv && uv pip install -q --python .venv/bin/python ${list} && .venv/bin/python ${run}; else python3 -m pip install -q --disable-pip-version-check ${list} && python3 ${run}; fi`;
};
