import {
	commitToBranch,
	defaultBranchOf,
	filesOf,
	headOf,
	setSetting,
	setTemplateConfig,
	templateConfigOf,
} from "../lib/code-repo";
import { kvGet, kvSet, pg } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { endpointNotFound } from "../lib/conjure";
import { byRid, files as datasetFiles, now } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/repository-bootstrapper/api";

const repositoryFiles = async (rid: string, branch?: string) => {
	const hash = headOf(rid, branch);
	const [commit] = await pg`select files from code_commits where repo_rid = ${rid} and hash = ${hash}`;
	return new Map<string, string>(Object.entries(commit?.files ?? {}));
};

const pythonVersion = (files: Map<string, string>) => {
	for (const [path, content] of files) {
		if (!/(?:runtime\.txt|\.python-version|Pipfile|pyproject\.toml)$/.test(path)) continue;
		const version = content.match(/(?:python[- ]?|python_version\s*=\s*["']?)(3\.\d+(?:\.\d+)?)/i);
		if (version) return version[1];
	}
	return null;
};

const pythonLibraries = (files: Map<string, string>) => {
	const names = new Set<string>();
	for (const [path, content] of files) {
		if (!/(?:requirements[^/]*\.txt|pyproject\.toml|setup\.py)$/.test(path)) continue;
		for (const line of content.split("\n")) {
			const match = path.endsWith(".txt") ? line.match(/^\s*([a-zA-Z][\w.-]*)/) : line.match(/["']([a-zA-Z][\w.-]*)(?:[><=~!][^"']*)?["']/);
			if (match && !line.trim().startsWith("#")) names.add(match[1].toLowerCase().replaceAll("-", "_"));
		}
	}
	return [...names].sort();
};

const taskRunner = (files: Map<string, string>) =>
	[...files.keys()].some((path) => /(?:^|\/)(?:\.fossantir-ci\.yml|\.github\/workflows\/[^/]+\.ya?ml|Makefile)$/.test(path));

type TemplateFiles = (name: string, projectPath: string) => Map<string, string>;

const moduleName = (name: string) => {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "");
	if (!slug) return "myproject";
	return /^[0-9]/.test(slug) ? `p_${slug}` : slug;
};

const pythonTransformsFiles: TemplateFiles = (name, projectPath) => {
	const pkg = moduleName(name);
	return new Map([
		[
			"transforms-python/setup.py",
			`from setuptools import find_packages, setup\n\nsetup(\n    name="${pkg}",\n    version="0.0.0",\n    description="Python transforms for ${name}",\n    packages=find_packages(where="src"),\n    package_dir={"": "src"},\n)\n`,
		],
		[`transforms-python/src/${pkg}/__init__.py`, ""],
		[
			`transforms-python/src/${pkg}/pipeline.py`,
			`from transforms.api import Pipeline\n\nfrom ${pkg} import datasets\n\nmy_pipeline = Pipeline()\nmy_pipeline.discover_transforms(datasets)\n`,
		],
		[`transforms-python/src/${pkg}/datasets/__init__.py`, ""],
		[
			`transforms-python/src/${pkg}/datasets/example.py`,
			`from transforms.api import Input, Output, transform_df\n\n\n@transform_df(\n    Output("${projectPath}/${pkg}_output"),\n    source_df=Input("${projectPath}/${pkg}_input"),\n)\ndef compute(source_df):\n    return source_df\n`,
		],
		["transforms-python/src/test/__init__.py", ""],
		[
			"transforms-python/src/test/test_example.py",
			`def test_placeholder():\n    assert True\n`,
		],
		[
			"README.md",
			`# ${name}\n\nPython transforms repository. Transforms live in transforms-python/src/${pkg}/datasets.\n`,
		],
	]);
};

const typescriptFunctionsFiles: TemplateFiles = (name) =>
	new Map([
		[
			"functions-typescript/package.json",
			`${JSON.stringify(
				{
					name: moduleName(name).replace(/_/g, "-"),
					version: "0.0.0",
					private: true,
					main: "src/index.ts",
				},
				null,
				2,
			)}\n`,
		],
		[
			"functions-typescript/tsconfig.json",
			`${JSON.stringify(
				{
					compilerOptions: {
						target: "ES2022",
						module: "ESNext",
						moduleResolution: "Bundler",
						strict: true,
					},
					include: ["src"],
				},
				null,
				2,
			)}\n`,
		],
		[
			"functions-typescript/src/index.ts",
			`import { Function } from "@foundry/functions-api";\n\nexport class MyFunctions {\n    @Function()\n    public greet(name: string): string {\n        return \`Hello, \${name}\`;\n    }\n}\n`,
		],
		["README.md", `# ${name}\n\nTypeScript functions repository.\n`],
	]);

const pythonFunctionsFiles: TemplateFiles = (name) => {
	const pkg = moduleName(name);
	return new Map([
		[
			"python-functions/setup.py",
			`from setuptools import find_packages, setup\n\nsetup(\n    name="${pkg}",\n    version="0.0.0",\n    packages=find_packages(where="python"),\n    package_dir={"": "python"},\n)\n`,
		],
		[`python-functions/python/${pkg}/__init__.py`, ""],
		[
			`python-functions/python/${pkg}/functions.py`,
			`from functions.api import function\n\n\n@function\ndef greet(name: str) -> str:\n    return f"Hello, {name}"\n`,
		],
		["README.md", `# ${name}\n\nPython functions repository.\n`],
	]);
};

const rstudioFiles = () => {
	const dataset = datasetFiles.find(
		(file) => file.datasetRid === "ri.foundry.main.dataset.flights",
	);
	return new Map([
		...(dataset ? [["flights.csv", dataset.content] as const] : []),
		[
			"analysis.R",
			`# RStudio Workspace Analysis\nflights <- read.csv("flights.csv")\nhead(flights)\nsummary(flights)\n`,
		],
		[
			"README.md",
			"# RStudio Workspace\n\nAnalyze datasets and run R scripts in this RStudio workspace.\n",
		],
	]);
};

const jupyterFiles = () => {
	const dataset = datasetFiles.find(
		(file) => file.datasetRid === "ri.foundry.main.dataset.flights",
	);
	if (!dataset) return undefined;
	return new Map([
		["flights.csv", dataset.content],
		[
			"flights.ipynb",
			JSON.stringify({
				nbformat: 4,
				nbformat_minor: 5,
				metadata: {
					kernelspec: {
						display_name: "Python 3",
						language: "python",
						name: "python3",
					},
				},
				cells: [
					{
						id: "flights",
						cell_type: "code",
						metadata: {},
						execution_count: null,
						outputs: [],
						source: [
							"import csv\n",
							'with open("flights.csv") as source:\n',
							"    flights = list(csv.DictReader(source))\n",
							"flights",
						],
					},
				],
			}),
		],
	]);
};

const vscodeFiles = () => {
	const dataset = datasetFiles.find(
		(file) => file.datasetRid === "ri.foundry.main.dataset.flights",
	);
	if (!dataset) return undefined;
	return new Map([
		["flights.csv", dataset.content],
		[
			"main.py",
			'import csv\n\nwith open("flights.csv") as source:\n    flights = list(csv.DictReader(source))\n\nprint(f"Loaded {len(flights)} flights")\nfor flight in flights:\n    print(flight)\n',
		],
		[
			"README.md",
			"# VS Code workspace\n\nEdit and run the local flights dataset in a VS Code container.\n",
		],
	]);
};

type ParentTemplate = {
	id: string;
	title: string;
	description: string;
	displayInFrontend: boolean;
	recommendedIde?: string;
	repositoryCategory?: string;
	languages: string[];
	files?: TemplateFiles;
	snippet?: {
		path: string;
		language: string;
		fileExtension: string;
		title: string;
		description: string;
	};
};

type ChildTemplate = ParentTemplate & {
	parentId: string;
	recommended?: boolean;
	files: TemplateFiles;
};

const parentTemplates: ParentTemplate[] = [
	{
		id: "jupyter-workspaces",
		title: "Jupyter workspace",
		description: "Analyze local datasets in a Python notebook.",
		displayInFrontend: true,
		recommendedIde: "JUPYTER",
		repositoryCategory: "ANALYTICS",
		languages: ["python"],
		files: jupyterFiles,
		snippet: {
			path: "flights.ipynb",
			language: "PYTHON",
			fileExtension: ".ipynb",
			title: "Flights analysis",
			description: "A Python notebook that loads the flights dataset.",
		},
	},
	{
		id: "rstudio-workspaces",
		title: "RStudio workspace",
		description: "Analyze local datasets with R scripts and interactive R console.",
		displayInFrontend: true,
		recommendedIde: "RSTUDIO",
		repositoryCategory: "ANALYTICS",
		languages: ["r"],
		files: rstudioFiles,
		snippet: {
			path: "analysis.R",
			language: "R",
			fileExtension: ".R",
			title: "Flights R analysis",
			description: "An R script that loads and summarizes the flights dataset.",
		},
	},
	{
		id: "rstudio-workspaces",
		title: "RStudio workspace",
		description: "Explore local datasets in an R session.",
		displayInFrontend: true,
		recommendedIde: "RSTUDIO",
		repositoryCategory: "ANALYTICS",
		languages: ["r"],
		files: rstudioFiles,
		snippet: {
			path: "analysis.R",
			language: "R",
			fileExtension: ".R",
			title: "Flights analysis",
			description: "An R script that loads the flights dataset.",
		},
	},
	{
		id: "vscode-workspaces",
		title: "VS Code workspace",
		description: "Edit and run local datasets in a VS Code container.",
		displayInFrontend: true,
		recommendedIde: "VSCODE",
		repositoryCategory: "ANALYTICS",
		languages: ["python"],
		files: vscodeFiles,
		snippet: {
			path: "main.py",
			language: "PYTHON",
			fileExtension: ".py",
			title: "Flights loader",
			description: "A Python script that loads the flights dataset.",
		},
	},
	{
		id: "transforms",
		title: "Transforms",
		description: "Build datasets with code.",
		displayInFrontend: false,
		repositoryCategory: "PIPELINES",
		languages: ["python"],
	},
	{
		id: "typescript-functions",
		title: "TypeScript functions",
		description: "Write reusable functions in TypeScript.",
		displayInFrontend: true,
		recommendedIde: "CODE_REPOSITORIES",
		repositoryCategory: "FUNCTIONS",
		languages: ["typescript"],
		files: typescriptFunctionsFiles,
		snippet: {
			path: "functions-typescript/src/index.ts",
			language: "TYPESCRIPT",
			fileExtension: ".ts",
			title: "Greeting function",
			description: "A function that returns a greeting.",
		},
	},
	{
		id: "python-functions",
		title: "Python functions",
		description: "Write reusable functions in Python.",
		displayInFrontend: true,
		recommendedIde: "CODE_REPOSITORIES",
		repositoryCategory: "FUNCTIONS",
		languages: ["python"],
		files: pythonFunctionsFiles,
		snippet: {
			path: "python-functions/python/example/functions.py",
			language: "PYTHON",
			fileExtension: ".py",
			title: "Greeting function",
			description: "A function that returns a greeting.",
		},
	},
	{
		id: "pilot-template",
		title: "Pilot App",
		description: "Create an app using Pilot.",
		displayInFrontend: false,
		repositoryCategory: "APPS",
		languages: ["typescript", "react"],
		files: () => {
			const files = new Map<string, string>();
			files.set("package.json", "{}");
			files.set("README.md", "# Pilot App");
			return files;
		}
	},
];

const childTemplates: ChildTemplate[] = [
	{
		id: "python",
		parentId: "transforms",
		title: "Python transforms",
		description:
			"Transform datasets with Python and a Spark-style DataFrame API.",
		displayInFrontend: true,
		recommended: true,
		recommendedIde: "CODE_REPOSITORIES",
		repositoryCategory: "PIPELINES",
		languages: ["python"],
		files: pythonTransformsFiles,
		snippet: {
			path: "transforms-python/src/example/datasets/example.py",
			language: "PYTHON",
			fileExtension: ".py",
			title: "Dataset transform",
			description:
				"A transform that reads an input dataset and writes an output dataset.",
		},
	},
];

const templateView = (template: ParentTemplate | ChildTemplate) => {
	const { files, snippet, ...view } = template;
	return { ...view, templateTokens: {} };
};

export const listCodeTemplates = () =>
	[...parentTemplates, ...childTemplates].map(templateView);

const findTemplate = (id: string) =>
	[...parentTemplates, ...childTemplates].find(
		(template) => template.id === id,
	);

const fileTemplateView = (template: ParentTemplate | ChildTemplate) =>
	template.snippet
		? [
				{
					id: `${template.id}-example`,
					title: template.snippet.title,
					description: template.snippet.description,
					language: template.snippet.language,
					fileExtension: template.snippet.fileExtension,
					recommended: true,
				},
			]
		: [];

const templateCatalog = async () => {
	const saved = await kvGet<{ parentTemplates: ReturnType<typeof templateView>[]; childTemplates: ReturnType<typeof templateView>[]; fileTemplates: Record<string, ReturnType<typeof fileTemplateView>> }>("repository-bootstrapper", "catalog");
	if (saved) return saved;
	const catalog = { parentTemplates: parentTemplates.map(templateView), childTemplates: childTemplates.map(templateView), fileTemplates: Object.fromEntries([...parentTemplates, ...childTemplates].map((template) => [template.id, fileTemplateView(template)])) };
	await kvSet("repository-bootstrapper", "catalog", catalog);
	return catalog;
};

const renderFile = (input: Record<string, unknown>) => {
	const owner = findTemplate(String(input.childTemplateId ?? input.templateId ?? ""));
	const snippet = owner?.snippet;
	if (!owner?.files || !snippet || input.templateFileId !== `${owner.id}-example`) return undefined;
	const repo = typeof input.ownerResourceRid === "string" ? byRid(input.ownerResourceRid) : undefined;
	const variables = Array.isArray(input.resolvedVariables) ? input.resolvedVariables : [];
	const values = Object.fromEntries(variables.map((item: { name?: string; key?: string; value?: unknown }) => [item.name ?? item.key, String(item.value ?? "")]));
	const path = snippet.path.replace("/example/", `/${moduleName(repo?.name ?? "example")}/`);
	const source = owner.files(repo?.name ?? "example", repo ? pathOf(repo) : "/Home/Example").get(path);
	if (source === undefined) return undefined;
	return { sourceCode: source.replace(/\{\{([\w.-]+)\}\}/g, (match, key: string) => values[key] ?? match), path };
};

const commitInitial = async (
	rid: string,
	files: Map<string, string>,
	message: string,
) => {
	const stamp = now();
	await commitToBranch(rid, defaultBranchOf(rid), message, files);
	return stamp;
};

const errorResponse = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters?: Record<string, unknown>,
) =>
	json(
		{ errorCode, errorName, ...(parameters ? { parameters } : {}) },
		{ status },
	);

const pathOf = (resource: NonNullable<ReturnType<typeof byRid>>) => {
	const parent = resource.parent ? byRid(resource.parent) : undefined;
	return parent ? `/Home/${parent.name}` : "/Home";
};

export default {
	name: "repository-bootstrapper",
	prefix,
	async handle(ctx: Ctx) {
		const bootstrap =
			/^\/repository-bootstrapper\/api\/repos\/([^/]+)\/bootstrap$/.exec(
				ctx.path,
			);
		if (ctx.method === "POST" && bootstrap) {
			const rid = decodeURIComponent(bootstrap[1]);
			const repo = byRid(rid);
			if (repo?.type !== "code-repository")
				return errorResponse(
					404,
					"NOT_FOUND",
					"Default:NotFound",
				);
			const input = await ctx.body();
			const parent = parentTemplates.find(
				(template) => template.id === input?.parentTemplateId,
			);
			if (!parent)
				return errorResponse(
					400,
					"INVALID_ARGUMENT",
					"Default:InvalidArgument",
				);
			const requested = new Set(
				Object.values(
					(input?.childTemplateIdsByPath ?? {}) as Record<string, unknown>,
				),
			);
			const child = childTemplates.find(
				(template) =>
					template.parentId === parent.id && requested.has(template.id),
			);
			const build = child?.files ?? parent.files;
			if (!build && parent.id !== "jupyter-workspaces")
				return errorResponse(
					400,
					"INVALID_ARGUMENT",
					"Default:InvalidArgument",
				);
			const files = new Map<string, string>();
			if (filesOf(rid).size)
				return errorResponse(
					409,
					"CONFLICT",
					"Default:Conflict",
				);
			const generated = build ? build(repo.name, pathOf(repo)) : jupyterFiles();
			if (!generated)
				return errorResponse(
					404,
					"NOT_FOUND",
					"Default:NotFound",
				);
			for (const [path, content] of generated) files.set(path, content);
			await setTemplateConfig(rid, {
				parentTemplateId: parent.id,
				childTemplates: child ? [{ id: child.id }] : [],
			});
			repo.updatedAt = await commitInitial(
				rid,
				files,
				parent.id === "jupyter-workspaces"
					? "Initialize Jupyter workspace"
					: `Initialize ${child?.title ?? parent.title} repository`,
			);
			return new Response(null, { status: 204 });
		}
		if (ctx.method === "POST" && ctx.path === `${prefix}/validate/create-block-version-for-repo`) {
			const input = await ctx.body();
			const repositoryRid = input?.repositoryRid;
			if (typeof repositoryRid !== "string" || byRid(repositoryRid)?.type !== "code-repository") return errorResponse(404, "NOT_FOUND", "Default:NotFound");
			await assertAccess(repositoryRid, READ);
			const files = await repositoryFiles(repositoryRid, typeof input.branch === "string" ? input.branch : undefined);
			const errors: Record<string, unknown>[] = [];
			if (files.size === 0) errors.push({ type: "emptyRepository", message: "The repository has no files" });
			for (const [path, content] of files) if (path.endsWith(".json")) try { JSON.parse(content); } catch { errors.push({ type: "invalidJson", path, message: `${path} is not valid JSON` }); }
			return json({ errors, jobSpecErrors: [] });
		}
		if (ctx.method === "POST" && ctx.path === `${prefix}/validate/create-block-version`) {
			const input = await ctx.body();
			const resources = Array.isArray(input?.resources) ? input.resources : Array.isArray(input?.packagingRequest?.resources) ? input.packagingRequest.resources : [];
			const errors = resources.flatMap((resource: unknown, index: number) => {
				const rid = resource && typeof resource === "object" ? (resource as { rid?: unknown }).rid : resource;
				return typeof rid === "string" && byRid(rid) ? [] : [{ type: "resourceNotFound", index, rid, message: `Resource ${String(rid)} does not exist` }];
			});
			return json({ errors, jobSpecErrors: [] });
		}
		if (ctx.method === "POST" && ctx.path === `${prefix}/repos/upgrade-metadata/all`) {
			const input = await ctx.body();
			const rids = Array.isArray(input) ? input : Array.isArray(input?.repositoryRids) ? input.repositoryRids : [];
			const result: Record<string, unknown> = {};
			for (const rid of rids) {
				if (typeof rid !== "string" || byRid(rid)?.type !== "code-repository") continue;
				await assertAccess(rid, READ);
				const files = await repositoryFiles(rid);
				result[rid] = { pythonVersion: pythonVersion(files), libraryNames: pythonLibraries(files), taskRunnerEnabled: taskRunner(files) };
			}
			return json(result);
		}
		const intervention = /^\/repository-bootstrapper\/api\/repos\/pythonReposUnderInterventionWithPriority\/([^/]+)$/.exec(ctx.path);
		if (ctx.method === "GET" && intervention) {
			const rows = await pg`select repo_rid, settings from code_repo_meta`;
			return json(rows.filter((row) => byRid(row.repo_rid)?.type === "code-repository" && row.settings?.pythonIntervention === decodeURIComponent(intervention[1])).map((row) => row.repo_rid));
		}
		const allowlist = /^\/repository-bootstrapper\/api\/repos\/python-allowlisted\/([^/]+)$/.exec(ctx.path);
		if (allowlist && (ctx.method === "PUT" || ctx.method === "DELETE")) {
			const rid = decodeURIComponent(allowlist[1]);
			if (byRid(rid)?.type !== "code-repository") return errorResponse(404, "NOT_FOUND", "Default:NotFound");
			await setSetting(rid, "pythonAllowlisted", ctx.method === "PUT");
			return new Response(null, { status: 204 });
		}
		const metadata = /^\/repository-bootstrapper\/api\/repos\/([^/]+)\/(pythonLibraries|pythonVersion|taskRunnerEnabled|canAllowlistPythonVersion)$/.exec(ctx.path);
		if (ctx.method === "GET" && metadata) {
			const rid = decodeURIComponent(metadata[1]);
			if (byRid(rid)?.type !== "code-repository") return errorResponse(404, "NOT_FOUND", "Default:NotFound");
			const files = await repositoryFiles(rid, ctx.url.searchParams.get("branch") || undefined);
			if (metadata[2] === "pythonLibraries") return json({ libraryNames: pythonLibraries(files) });
			if (metadata[2] === "pythonVersion") return json({ pythonVersion: pythonVersion(files) });
			if (metadata[2] === "taskRunnerEnabled") return json({ taskRunnerEnabled: taskRunner(files) });
			const [meta] = await pg`select settings from code_repo_meta where repo_rid = ${rid}`;
			return json({ canAllowlist: !meta?.settings?.pythonAllowlisted && [...files.keys()].some((path) => path.endsWith(".py")) });
		}
		if (ctx.method === "GET" && ctx.path === `${prefix}/templates`) {
			const catalog = await templateCatalog();
			return json({ parentTemplates: catalog.parentTemplates, childTemplates: catalog.childTemplates });
		}
		const childRequest = /^\/repository-bootstrapper\/api\/repos\/([^/]+)\/child-templates$/.exec(ctx.path);
		if (ctx.method === "POST" && childRequest) {
			const rid = decodeURIComponent(childRequest[1]);
			const repo = byRid(rid);
			if (repo?.type !== "code-repository") return errorResponse(404, "NOT_FOUND", "Default:NotFound");
			const input = await ctx.body();
			const selections = Object.values((input?.childTemplateIdsByPath ?? {}) as Record<string, string>);
			const selected = selections.flatMap((id) => {
				const found = childTemplates.find((template) => template.id === id);
				return found ? [found] : [];
			});
			if (!selections.length || selected.length !== selections.length) return errorResponse(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
			const branch = String(input?.branch ?? defaultBranchOf(rid));
			const files = await repositoryFiles(rid, branch);
			for (const template of selected) for (const [file, content] of template.files(repo.name, pathOf(repo))) {
				if (files.has(file)) continue;
				files.set(file, content);
			}
			await commitToBranch(rid, branch, "Add child templates", files);
			const config = templateConfigOf(rid);
			await setTemplateConfig(rid, { parentTemplateId: config?.parentTemplateId ?? selected[0].parentId, childTemplates: [...new Map([...(config?.childTemplates ?? []), ...selected.map((template) => ({ id: template.id }))].map((template) => [template.id, template])).values()] });
			return new Response(null, { status: 204 });
		}
		const fileTemplates =
			/^\/repository-bootstrapper\/api\/templates\/([^/]+)\/file-templates$/.exec(
				ctx.path,
			);
		const fileTemplateOwner = fileTemplates
			? findTemplate(decodeURIComponent(fileTemplates[1]))
			: undefined;
		if (ctx.method === "GET" && fileTemplateOwner) {
			const catalog = await templateCatalog();
			return json({ templateFiles: catalog.fileTemplates[fileTemplateOwner.id] ?? [] });
		}
		if ((ctx.method === "PUT" || ctx.method === "POST") && (ctx.path === `${prefix}/templates/render-template` || ctx.path === `${prefix}/templates/render-template-v2`)) {
			const input = await ctx.body();
			if (typeof input?.ownerResourceRid === "string" && byRid(input.ownerResourceRid)) await assertAccess(input.ownerResourceRid, ctx.method === "PUT" && ctx.path.endsWith("/render-template") ? WRITE : READ);
			const rendered = renderFile(input ?? {});
			if (!rendered) return errorResponse(404, "NOT_FOUND", "Default:NotFound");
			if (ctx.method === "PUT" && ctx.path.endsWith("/render-template")) {
				const rid = String(input?.ownerResourceRid ?? "");
				if (byRid(rid)?.type !== "code-repository") return errorResponse(404, "NOT_FOUND", "Default:NotFound");
				const files = new Map(filesOf(rid));
				files.set(rendered.path, rendered.sourceCode);
				await commitToBranch(rid, defaultBranchOf(rid), "Render template file", files);
			}
			return json({ sourceCode: rendered.sourceCode });
		}
		if (
			ctx.method === "GET" &&
			/^\/repository-bootstrapper\/api\/repos\/[^/]+\/taskRunnerEnabled$/.test(
				ctx.path,
			)
		)
			return json(false);
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`))
			return undefined;
		return endpointNotFound("RepositoryBootstrapper", ctx.method, ctx.path);
	},
} satisfies Service;
