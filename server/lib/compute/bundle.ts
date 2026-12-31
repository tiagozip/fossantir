import { join } from "node:path";

const bundles = new Map<string, Promise<string>>();

export const workerBundle = (name: "train-worker" | "predict-worker" | "serve-worker") => {
	const cached = bundles.get(name);
	if (cached) return cached;
	const built = Bun.build({
		entrypoints: [join(import.meta.dir, "workers", `${name}.ts`)],
		target: "node",
		format: "esm",
		minify: true,
	}).then((output) => {
		const [file] = output.outputs;
		if (!output.success || !file)
			throw new Error(`the ${name} bundle failed: ${output.logs.map(String).join("\n")}`);
		return file.text();
	});
	bundles.set(name, built);
	built.catch(() => bundles.delete(name));
	return built;
};
