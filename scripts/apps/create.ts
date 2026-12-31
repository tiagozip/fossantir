import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	allowPositionals: true,
	options: {
		template: { type: "string", short: "t", default: "js" },
		ontology: { type: "string", default: "fossantir" },
		"object-type": { type: "string", default: "flights" },
		url: { type: "string", default: "http://localhost:5173" },
	},
});

const target = positionals[0];
const template = values.template ?? "js";
if (!target || !["js", "react"].includes(template)) {
	console.error(
		"usage: bun scripts/apps/create.ts <dir> [--template js|react] [--ontology fossantir] [--object-type flights] [--url http://localhost:5173]",
	);
	process.exit(1);
}

const dir = resolve(target);
if (existsSync(dir) && readdirSync(dir).length) {
	console.error(`${dir} is not empty`);
	process.exit(1);
}

const name = basename(dir)
	.toLowerCase()
	.replace(/[^a-z0-9-]+/g, "-")
	.replace(/^-+|-+$/g, "");
const ontology = values.ontology ?? "fossantir";
const objectType = values["object-type"] ?? "flights";
const url = values.url ?? "http://localhost:5173";
const deployScript = resolve(import.meta.dir, "deploy-hosted.ts");

const client = `const base = import.meta.env?.VITE_FOSSANTIR_URL ?? "";
const token = import.meta.env?.VITE_FOSSANTIR_TOKEN;

const request = async (method, path, body) => {
	const response = await fetch(\`\${base}/api/v2/ontologies/${ontology}\${path}\`, {
		method,
		credentials: "include",
		headers: {
			...(token ? { authorization: \`Bearer \${token}\` } : {}),
			...(body ? { "content-type": "application/json" } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	if (!response.ok) throw new Error(\`\${method} \${path}: \${response.status}\`);
	return response.json();
};

export const client = {
	objectType: (type) => request("GET", \`/objectTypes/\${type}\`),
	objects: (type, { where, pageSize = 20, pageToken } = {}) =>
		request("POST", \`/objects/\${type}/search\`, { where, pageSize, pageToken }),
	query: (apiName, parameters = {}) =>
		request("POST", \`/queries/\${apiName}/execute\`, { parameters }),
	action: (apiName, parameters = {}) =>
		request("POST", \`/actions/\${apiName}/apply\`, {
			parameters,
			options: { returnEdits: "ALL" },
		}),
};
`;

const readme = (run: string) => `# ${name}

an app on the fossantir Ontology API v2, made with \`scripts/apps/create.ts\`.

${run}

deploy to the instance with \`FOSSANTIR_URL=${url} FOSSANTIR_TOKEN=<token> bun ${deployScript} <built folder> ${name}\`. it is then served at \`${url}/fossantir/apps/${name}/\` and uses the signed-in session.
`;

const jsFiles: Record<string, string> = {
	"index.html": `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<h1>${objectType}</h1>
<p id="status">loading</p>
<table id="rows"></table>
<script type="module" src="app.js"></script>
</body>
</html>
`,
	"style.css": `body { font: 14px system-ui, sans-serif; margin: 24px; color: #1c2127; background: #fff; }
table { border-collapse: collapse; }
td, th { border-bottom: 1px solid #dce0e5; padding: 4px 8px; text-align: left; }
`,
	"client.js": client,
	"app.js": `import { client } from "./client.js";

const status = document.getElementById("status");
const table = document.getElementById("rows");

try {
	const type = await client.objectType("${objectType}");
	const columns = Object.keys(type.properties);
	const { data } = await client.objects("${objectType}");
	table.innerHTML = \`<tr>\${columns.map((c) => \`<th>\${c}</th>\`).join("")}</tr>\`;
	for (const row of data) {
		const tr = table.insertRow();
		for (const c of columns) tr.insertCell().textContent = row[c] ?? "";
	}
	status.textContent = \`\${data.length} \${type.pluralDisplayName.toLowerCase()}\`;
} catch (error) {
	status.textContent = error.message;
}
`,
	"README.md": readme(
		"there is no build step. serve the folder or deploy it as is.",
	),
};

const reactFiles: Record<string, string> = {
	"package.json": `${JSON.stringify(
		{
			name,
			private: true,
			type: "module",
			scripts: {
				dev: "vite",
				build: "vite build",
				deploy: `vite build && bun ${deployScript} dist ${name}`,
			},
			dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
			devDependencies: { "@vitejs/plugin-react": "^4.3.4", vite: "^5.4.11" },
		},
		null,
		"\t",
	)}\n`,
	"vite.config.js": `import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	base: "./",
	plugins: [react()],
	server: { proxy: { "/api": "${url}" } },
});
`,
	"index.html": `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
</head>
<body>
<div id="root"></div>
<script type="module" src="/src/main.jsx"></script>
</body>
</html>
`,
	"src/client.js": client,
	"src/main.jsx": `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";

createRoot(document.getElementById("root")).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
`,
	"src/App.jsx": `import { useEffect, useState } from "react";
import { client } from "./client.js";

export const App = () => {
	const [type, setType] = useState();
	const [rows, setRows] = useState([]);
	const [error, setError] = useState();

	useEffect(() => {
		Promise.all([client.objectType("${objectType}"), client.objects("${objectType}")])
			.then(([t, page]) => {
				setType(t);
				setRows(page.data);
			})
			.catch((e) => setError(e.message));
	}, []);

	if (error) return <p>{error}</p>;
	if (!type) return <p>loading</p>;
	const columns = Object.keys(type.properties);
	return (
		<main>
			<h1>{type.pluralDisplayName}</h1>
			<table>
				<thead>
					<tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr key={row.__primaryKey}>
							{columns.map((c) => <td key={c}>{String(row[c] ?? "")}</td>)}
						</tr>
					))}
				</tbody>
			</table>
		</main>
	);
};
`,
	".env.example": `VITE_FOSSANTIR_URL=
VITE_FOSSANTIR_TOKEN=
`,
	".gitignore": "node_modules\ndist\n.env\n",
	"README.md": readme(
		"run `bun install`, then `bun run dev`. the dev server proxies `/api` to the instance, so set `VITE_FOSSANTIR_TOKEN` in `.env` to a personal access token. `bun run deploy` builds and uploads `dist/`.",
	),
};

const files = template === "react" ? reactFiles : jsFiles;
for (const [path, content] of Object.entries(files)) {
	const full = join(dir, path);
	mkdirSync(dirname(full), { recursive: true });
	writeFileSync(full, content);
}
console.log(`created ${template} app ${name} in ${dir}`);
