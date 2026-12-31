import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "fs";
import { timingSafeEqual } from "crypto";
import { basename, dirname, isAbsolute, join, normalize, relative as relativePath, resolve as resolvePath, sep } from "path";
import { tmpdir } from "os";
import { kvGet, kvSet, pg } from "../db";
import {
	commitToBranch,
	defaultBranchOf,
	filesAt,
	filesOf,
	resolve,
	shortRef,
} from "../lib/code-repo";
import { AccessDeniedError, assertAccess, READ, requireWrite, WRITE } from "../lib/access";
import { getUser } from "../lib/accounts";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import { repositoryInfo } from "./artifacts";
import { codeExecutionAllowed, notebookJson, runNotebook } from "../lib/notebook-runtime";
import { persistentArray } from "../lib/persistent-state";
import { sandboxAvailable, sandboxed, sandboxEnv } from "../lib/sandbox";
import { inlineScriptJson } from "../lib/user-content";
import { me, now, resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";
import { hasType } from "./_checkpoints-matchers";

const prefix = "/foundry-container-service/api";
const defaultBranch = "master";

type Version = {
	versionId: string;
	containerRid: string;
	branch: string;
	createdBy: string;
	createdAt: string;
	spec: unknown;
};
export type Deployment = {
	deploymentRid: string;
	containerRid: string;
	branch: string;
	versionId: string | null;
	externalId: string | null;
	status: string;
	sessionToken: string;
	url: string;
	createdBy: string;
	createdAt: string;
	session?: Record<string, unknown>;
	pausedAt?: string;
	refreshCount?: number;
	backingRepositoryRids?: string[];
};
type Container = {
	rid: string;
	name: string;
	kind: string;
	repositoryRid: string | null;
	projectRid: string | null;
	license: unknown;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	spec: unknown;
};

const persistedContainers = await persistentArray<Container>(
	"code-workspaces",
	"containers",
);
const persistedVersions = await persistentArray<Version>(
	"code-workspaces",
	"versions",
);
const persistedDeployments = await persistentArray<Deployment>(
	"code-workspaces",
	"deployments",
);
export const containers: Container[] = persistedContainers.values;
export const versions: Version[] = persistedVersions.values;
export const deployments: Deployment[] = persistedDeployments.values;
const saveContainers = persistedContainers.save;
const saveVersions = persistedVersions.save;
const saveDeployments = persistedDeployments.save;

const containerOf = (c: Container) => ({
	rid: c.rid,
	name: c.name,
	type: c.kind,
	imageType: c.kind,
	repositoryRid: c.repositoryRid,
	projectRid: c.projectRid,
	license: c.license,
	status: "STOPPED",
	defaultBranch,
	createdBy: c.createdBy,
	createdAt: c.createdAt,
	updatedAt: c.updatedAt,
});

const containerResponse = (c: Container) => json({ ...containerOf(c), container: containerOf(c) });

const versionOf = (v: Version) => ({
	versionId: v.versionId,
	containerRid: v.containerRid,
	branch: v.branch,
	createdBy: v.createdBy,
	createdAt: v.createdAt,
	spec: v.spec,
	...versionSpec(v),
});

const versionSpec = ({ spec }: Version) => {
	const { fallbackBranches = [], imageRid, runtime } = (spec ?? {}) as {
		fallbackBranches?: string[];
		imageRid?: string;
		runtime?: Record<string, unknown>;
	};
	return {
		fallbackBranches,
		imageRid: imageRid ?? runtime?.imageRid ?? null,
		runtime: { ...runtime, environmentVariables: runtime?.environmentVariables ?? {} },
	};
};

const page = <T>(name: string, items: T[], url: URL) => {
	const limit = Number(url.searchParams.get("limit")) || items.length;
	const start = Number(url.searchParams.get("pageToken")) || 0;
	const values = items.slice(start, start + limit);
	const next = start + limit;
	return { [name]: values, values, nextPageToken: next < items.length ? String(next) : null };
};

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { containerRid: rid },
		},
		{ status: 404 },
	);
const deploymentNotFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Compass:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { deploymentRid: rid },
		},
		{ status: 404 },
	);
const deploymentStatusOf = (deployment: Deployment) => ({
	deploymentRid: deployment.deploymentRid,
	containerRid: deployment.containerRid,
	status: deployment.status,
	statusV2: { type: deployment.status, __typename: "ContainerDeploymentStatus_Running" },
	flags: [],
});
const empty = () => new Response(null, { status: 204 });
const visibleDeployment = (deployment: Deployment) => {
	if (currentUser().isAdmin || deployment.createdBy === currentUser().id) return deployment;
	const { sessionToken: _token, url: _url, ...rest } = deployment;
	return rest;
};

const loopbackSwap = (origin: string) =>
	origin.replace(
		/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/,
		(_, host: string) =>
			`//${host === "localhost" ? "127.0.0.1" : "localhost"}`,
	);

const deploymentForProxy = (url: URL) => {
	const match =
		/^\/foundry-container-service\/api\/containers\/[^/]+\/proxy\/([^/]+)(?:\/execute|\/commit|\/save)?$/.exec(
			decodeURIComponent(url.pathname),
		);
	if (!match) return undefined;
	const deployment = deployments.find(
		(entry) => entry.deploymentRid === match[1],
	);
	if (
		deployment === undefined ||
		deployment.status !== "RUNNING" ||
		!(
			(url.searchParams.get("session_token") ?? "").length === deployment.sessionToken.length &&
			timingSafeEqual(
				Buffer.from(url.searchParams.get("session_token") ?? ""),
				Buffer.from(deployment.sessionToken),
			)
		)
	)
		return null;
	return deployment;
};

const workspaceBranch = (repositoryRid: string, branch: string | undefined) =>
	branch && resolve(repositoryRid, branch) ? shortRef(branch) : defaultBranchOf(repositoryRid);

const insideDir = (dir: string, path: string) => {
	if (!path || isAbsolute(path) || path.includes("\0")) return undefined;
	const full = resolvePath(dir, path);
	const rel = relativePath(resolvePath(dir), full);
	if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
	return full;
};

const writeInside = (dir: string, path: string, content: string) => {
	const fullPath = insideDir(dir, path);
	if (!fullPath || path.endsWith("/")) return false;
	mkdirSync(dirname(fullPath), { recursive: true });
	writeFileSync(fullPath, content);
	return true;
};

const writeWorkspaceFiles = (repositoryRid: string, dir: string, branch?: string) => {
	for (const [path, content] of filesAt(repositoryRid, workspaceBranch(repositoryRid, branch)))
		writeInside(dir, path, content);
};

const commandFor = (path: string): string[] | null => {
	if (path.endsWith(".py")) return ["python3"];
	if (path.endsWith(".R") || path.endsWith(".r"))
		return [process.env.FOSSANTIR_RSCRIPT || "Rscript"];
	if (path.endsWith(".ts") || path.endsWith(".js") || path.endsWith(".mjs"))
		return [Bun.which("node") ?? "node"];
	return null;
};

const interpreterConfig: Record<string, string[]> = { Rscript: ["/etc/R"] };

const interpreterConfigDirs = (command: string) =>
	(interpreterConfig[basename(command)] ?? []).filter((path) => existsSync(path));

const interpreterMissing = (command: string) =>
	`${command} is not available in this local runtime. The file has been saved; install ${command} to run it.`;

const executeTerminalCommand = async (
	deployment: Deployment,
	request: Record<string, unknown>,
) => {
	const container = containers.find((entry) => entry.rid === deployment.containerRid);
	if (!container) return deploymentNotFound(deployment.deploymentRid);
	const repositoryRid = container.repositoryRid;
	const root = mkdtempSync(join(tmpdir(), "fossantir-terminal-"));
	try {
		if (repositoryRid) writeWorkspaceFiles(repositoryRid, root, deployment.branch);
		const relative =
			typeof request.directory === "string"
				? request.directory.replace(/^\/home\/user\/repo\/?/, "").replace(/^\/+/, "")
				: "";
		if (relative.split("/").includes(".."))
			return json({ stdout: "", stderr: "directory escapes the workspace", exitCode: 2 });
		const cwd = relative === "" ? root : insideDir(root, relative);
		if (!cwd)
			return json({ stdout: "", stderr: "directory escapes the workspace", exitCode: 2 });
		mkdirSync(cwd, { recursive: true });
		const command = typeof request.command === "string" ? request.command : "";
		if (!command.trim())
			return json({ stdout: "", stderr: "command is required", exitCode: 2 });
		const sandbox = Bun.which("bwrap");
		if (!sandbox)
			return json({ error: "isolated terminal requires bubblewrap" }, { status: 503 });
		const binds = ["/usr", "/bin", "/lib", "/lib64"].flatMap((path) =>
			existsSync(path) ? ["--ro-bind", path, path] : [],
		);
		const child = Bun.spawn([
			sandbox, "--die-with-parent", "--unshare-all", ...binds,
			"--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp",
			"--bind", root, "/workspace", "--chdir", `/workspace/${relative}`,
			"/bin/sh", "-lc", command,
		], {
			cwd,
			env: { PATH: "/usr/bin:/bin", HOME: "/workspace", FOUNDRY_PROXY_TOKEN: deployment.sessionToken },
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		});
		const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
		const [exitCode, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);
		clearTimeout(timer);
		return json({ stdout, stderr, exitCode });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
};

const ownerMayExecute = async (deployment: Deployment) => {
	const mode = process.env.FOSSANTIR_CODE_EXECUTION ?? "admin";
	if (mode === "all") return true;
	if (mode !== "admin") return false;
	const owner = await getUser(deployment.createdBy);
	if (owner) return owner.status === "active" && owner.isAdmin;
	return deployment.createdBy === LEGACY_USER_ID;
};

const executionRefused = (subject: string, cells?: unknown[]) => {
	const refusal = { ok: false, stdout: "", error: `Code execution is disabled for ${subject}` };
	if (!cells) return json(refusal, { status: 403 });
	return json({ ...refusal, cells: cells.map(() => refusal), published: [] }, { status: 403 });
};

const runFile = async (
	repositoryRid: string,
	path: string,
	contents: string | undefined,
	branch?: string,
) => {
	const clean = normalize(path);
	if (!path || clean.startsWith("..") || clean.startsWith(sep) || clean.includes("\0") || path.split(sep).includes(".."))
		return { ok: false, stdout: "", error: "A path inside the workspace is required." };
	const command = commandFor(path);
	if (!command)
		return {
			ok: false,
			stdout: "",
			error: `No runtime is configured for ${path}.`,
		};
	const interpreter = Bun.which(command[0]);
	if (!interpreter) return { ok: false, stdout: "", error: interpreterMissing(command[0]) };
	if (!sandboxAvailable())
		return { ok: false, stdout: "", error: "isolated execution requires bubblewrap" };
	const dir = mkdtempSync(join(tmpdir(), "fossantir-workspace-"));
	try {
		if (!insideDir(dir, path))
			return { ok: false, stdout: "", error: "The file path must stay inside the workspace." };
		writeWorkspaceFiles(repositoryRid, dir, branch);
		if (contents !== undefined && !writeInside(dir, path, contents))
			return { ok: false, stdout: "", error: "A path inside the workspace is required." };
		const real = realpathSync(interpreter);
		const outside = ["/usr/", "/bin/", "/lib/", "/lib64/"].every((root) => !real.startsWith(root));
		const home = outside ? dirname(dirname(real)) : undefined;
		const child = Bun.spawn(
			sandboxed([outside ? real : interpreter, `./${clean}`], {
				workdir: dir,
				extraRoBinds: [...(home && home !== "/" ? [home] : []), ...interpreterConfigDirs(command[0])],
			}),
			{ env: sandboxEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" },
		);
		const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
		const [exitCode, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]).finally(() => clearTimeout(timer));
		if (exitCode === 0) return { ok: true, stdout, result: "" };
		return { ok: false, stdout, error: stderr || `Exited with ${exitCode}` };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

const commitFile = async (
	repositoryRid: string,
	branch: string,
	input: { path?: unknown; contents?: unknown; message?: unknown },
) => {
	const path = typeof input.path === "string" ? input.path.replace(/^\/+/, "") : "";
	if (!path || path.split("/").includes(".."))
		return json({ ok: false, error: "A file path is required." }, { status: 400 });
	if (typeof input.contents !== "string")
		return json({ ok: false, error: "File contents are required." }, { status: 400 });
	const target = workspaceBranch(repositoryRid, branch);
	const files = filesAt(repositoryRid, target);
	if (files.get(path) === input.contents)
		return json({ ok: true, changed: false, path });
	files.set(path, input.contents);
	const message =
		typeof input.message === "string" && input.message.trim()
			? input.message.trim()
			: `Update ${path}`;
	const commit = await commitToBranch(repositoryRid, target, message, files);
	return json({
		ok: true,
		changed: true,
		path,
		branch: target,
		commit: commit.hash,
		message,
	});
};

const outputParentOf = (container: Container) =>
	resources.find((r) => r.rid === container.rid)?.parent ??
	container.projectRid ??
	"ri.compass.main.folder.datasets";

const saveNotebook = async (
	container: Container,
	branch: string,
	input: { path?: unknown; cells?: unknown; message?: unknown },
) => {
	const repositoryRid = container.repositoryRid as string;
	const path = typeof input.path === "string" ? input.path.replace(/^\/+/, "") : "";
	if (!path.endsWith(".ipynb") || path.split("/").includes(".."))
		return json({ ok: false, error: "A .ipynb path is required." }, { status: 400 });
	if (!Array.isArray(input.cells))
		return json({ ok: false, error: "Notebook cells are required." }, { status: 400 });
	const response = await commitFile(repositoryRid, branch, {
		path,
		contents: notebookJson(input.cells.map(String)),
		message: input.message ?? `Save ${path}`,
	});
	const result = (await response.json()) as Record<string, unknown>;
	if (!result.ok) return json(result, { status: response.status });
	const rid = `ri.foundry-container-service.main.notebook.${repositoryRid.split(".").at(-1)}.${encodeURIComponent(path)}`;
	const stamp = now();
	const existing = resources.find((r) => r.rid === rid);
	if (existing) existing.updatedAt = stamp;
	else
		resources.push({
			rid,
			name: path.split("/").at(-1) ?? path,
			type: "jupyter-notebook",
			parent: outputParentOf(container),
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
			description: `${path} in ${container.name}`,
		});
	scheduleFlush();
	return json({ ...result, notebookRid: rid });
};

const notebookRuntimeHtml = (deployment: Deployment) => {
	const container = containers.find((entry) => entry.rid === deployment.containerRid);
	const repositoryRid = container?.repositoryRid;
	const files = repositoryRid ? filesOf(repositoryRid) : new Map<string, string>();
	const notebookPath = [...files.keys()].find((path) => path.endsWith(".ipynb"));
	const notebook = notebookPath ? files.get(notebookPath) : undefined;
	const parsed = notebook
		? (JSON.parse(notebook) as { cells?: Array<{ cell_type?: string; source?: string[] | string }> })
		: undefined;
	const cells =
		parsed?.cells
			?.filter((cell) => cell.cell_type === "code")
			.map((cell) =>
				Array.isArray(cell.source) ? cell.source.join("") : (cell.source ?? ""),
			) ?? [];
	const payload = inlineScriptJson({ notebookPath, cells });
	return `<!doctype html><meta charset="utf-8"><title>Notebook runtime</title><style>body{font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;background:#f6f7f9;color:#1f2933}.bar{display:flex;gap:8px;align-items:center;padding:10px 12px;background:white;border-bottom:1px solid #d8dde3;position:sticky;top:0}.cell{margin:12px;border:1px solid #ccd2d9;background:white;border-radius:4px;overflow:hidden}.input{display:block;box-sizing:border-box;width:100%;border:0;resize:vertical;font-family:"SFMono-Regular",Consolas,monospace;font-size:13px;background:#f3f5f7;padding:10px;min-height:60px}.output{white-space:pre-wrap;font-family:"SFMono-Regular",Consolas,monospace;padding:10px;border-top:1px solid #e1e5ea;min-height:20px}button{background:#1c6dd0;color:white;border:0;border-radius:3px;padding:6px 10px;cursor:pointer}button.plain{background:#e4e8ed;color:#1f2933}#status{margin-left:auto;color:#52606d}#published{margin:12px}</style><div class="bar"><strong>Notebook runtime ready</strong><span id="path"></span><button id="run">Run all</button><button class="plain" id="add">Add cell</button><button class="plain" id="save">Save</button><span id="status"></span></div><main id="cells"></main><div id="published"></div><script>const data=${payload};const path=data.notebookPath||"notebook.ipynb";document.getElementById("path").textContent=path;const root=document.getElementById("cells"),status=document.getElementById("status");function addCell(code){const cell=document.createElement("section");cell.className="cell";const input=document.createElement("textarea");input.className="input";input.spellcheck=false;input.value=code;input.rows=Math.max(3,code.split("\\n").length);const out=document.createElement("div");out.className="output";out.textContent="Not run";cell.append(input,out);root.appendChild(cell)}for(const code of data.cells)addCell(code);if(!data.cells.length)addCell("");const sources=()=>[...root.querySelectorAll(".input")].map(i=>i.value);async function post(action,body){const response=await fetch(location.pathname+"/"+action+location.search,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return response.json()}async function run(){const outs=[...root.querySelectorAll(".output")];for(const out of outs)out.textContent="Running...";const result=await post("execute",{cells:sources()});outs.forEach((out,i)=>{const r=result.cells[i];out.textContent=!r?"Skipped":r.ok?([r.stdout,r.result].filter(Boolean).join("\\n")||"(no output)"):(r.stdout||"")+r.error});const list=document.getElementById("published");list.textContent="";for(const p of result.published){const line=document.createElement("div");line.className="published-dataset";line.textContent="Published "+p.name+" ("+p.rowCount+" rows) to "+p.datasetRid;list.appendChild(line)}}async function save(){status.textContent="Saving...";const result=await post("save",{path,cells:sources()});status.textContent=result.ok?(result.changed?"Saved "+result.path:"No changes"):result.error}document.getElementById("run").addEventListener("click",run);document.getElementById("add").addEventListener("click",()=>addCell(""));document.getElementById("save").addEventListener("click",save);</script>`;
};

const runnablePath = (path: string) =>
	/\.(py|R|r|ts|js|mjs)$/.test(path);

const editorRuntimeHtml = (deployment: Deployment, kind: string) => {
	const container = containers.find((entry) => entry.rid === deployment.containerRid);
	const repositoryRid = container?.repositoryRid;
	const files = repositoryRid
		? filesAt(repositoryRid, workspaceBranch(repositoryRid, deployment.branch))
		: new Map<string, string>();
	const entries = [...files.entries()]
		.filter(([path]) => !path.endsWith("/"))
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([path, content]) => ({ path, content, runnable: runnablePath(path) }));
	const label = kind === "RSTUDIO" ? "RStudio runtime ready" : "VS Code runtime ready";
	const payload = inlineScriptJson({ label, files: entries });
	return `<!doctype html><meta charset="utf-8"><title>${label}</title><style>body{font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;height:100vh;display:flex;flex-direction:column;background:#1e1e1e;color:#d4d4d4}.bar{display:flex;gap:8px;align-items:center;padding:8px 12px;background:#2d2d2d;border-bottom:1px solid #3c3c3c}.bar strong{color:#fff}.body{flex:1;display:flex;min-height:0}.tree{width:220px;overflow:auto;background:#252526;border-right:1px solid #3c3c3c}.tree button{display:block;width:100%;text-align:left;background:none;border:0;color:#cccccc;padding:6px 12px;cursor:pointer;font:inherit}.tree button.active{background:#094771;color:#fff}.main{flex:1;display:flex;flex-direction:column;min-width:0}.editor{flex:1;width:100%;background:#1e1e1e;color:#d4d4d4;border:0;padding:12px;font-family:"SFMono-Regular",Consolas,monospace;resize:none}.console{height:160px;overflow:auto;white-space:pre-wrap;font-family:"SFMono-Regular",Consolas,monospace;background:#1b1b1b;border-top:1px solid #3c3c3c;padding:10px;color:#cccccc}button.run{background:#0e639c;color:white;border:0;border-radius:3px;padding:6px 12px;cursor:pointer}button.run:disabled{opacity:.5;cursor:default}.message{margin-left:auto;width:240px;background:#3c3c3c;color:#d4d4d4;border:1px solid #555;border-radius:3px;padding:5px 8px;font:inherit}</style><div class="bar"><strong id="label"></strong><span id="active"></span><button class="run" id="run">Run file</button><input class="message" id="message" placeholder="Commit message"><button class="run" id="save">Commit</button></div><div class="body"><nav class="tree" id="tree"></nav><div class="main"><textarea class="editor" id="editor" spellcheck="false"></textarea><pre class="console" id="console">Select a file to open it.</pre></div></div><script>const data=${payload};document.getElementById("label").textContent=data.label;const tree=document.getElementById("tree"),editor=document.getElementById("editor"),out=document.getElementById("console"),runBtn=document.getElementById("run"),active=document.getElementById("active");let current=null;function select(file,button){current=file;editor.value=file.content;active.textContent=file.path;runBtn.disabled=!file.runnable;for(const b of tree.children)b.classList.remove("active");button.classList.add("active");out.textContent=file.runnable?"Ready to run "+file.path:file.path+" is not runnable."}for(const file of data.files){const button=document.createElement("button");button.textContent=file.path;button.addEventListener("click",()=>select(file,button));tree.appendChild(button)}const firstRunnable=[...tree.children].find((_,i)=>data.files[i].runnable)||tree.children[0];if(firstRunnable)firstRunnable.click();async function run(){if(!current||!current.runnable)return;current.content=editor.value;out.textContent="Running "+current.path+"...";const response=await fetch(location.pathname+"/execute"+location.search,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({path:current.path,contents:editor.value})});const result=await response.json();out.textContent=result.ok?(result.stdout||"(no output)"):((result.stdout||"")+(result.error||""))}runBtn.addEventListener("click",run);async function save(){if(!current)return;const messageInput=document.getElementById("message");const message=messageInput.value.trim()||"Update "+current.path;out.textContent="Committing "+current.path+"...";const response=await fetch(location.pathname+"/commit"+location.search,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({path:current.path,contents:editor.value,message})});const result=await response.json();if(!result.ok){out.textContent=result.error||"Commit failed";return}current.content=editor.value;messageInput.value="";out.textContent=result.changed?"Committed "+result.path+" to "+result.branch+" ("+result.commit.slice(0,8)+")":"No changes to commit in "+result.path}document.getElementById("save").addEventListener("click",save);</script>`;
};

const kindOf = (deployment: Deployment) =>
	containers.find((entry) => entry.rid === deployment.containerRid)?.kind ??
	"JUPYTER";

const runtimeHtml = (deployment: Deployment) => {
	const kind = kindOf(deployment);
	if (kind === "RSTUDIO" || kind === "CODE" || kind === "VSCODE")
		return editorRuntimeHtml(deployment, kind);
	return notebookRuntimeHtml(deployment);
};

const notAuthorized = () =>
	new Response(
		'<!doctype html><meta charset="utf-8"><title>workspace</title><p>This workspace session is not authorized.</p>',
		{
			status: 403,
			headers: { "content-type": "text/html; charset=utf-8" },
		},
	);

export const containerProxyResponse = async (url: URL, req: Request) => {
	if (!decodeURIComponent(url.pathname).includes("/proxy/")) return undefined;
	const deployment = deploymentForProxy(url);
	if (deployment === undefined) return undefined;
	if (deployment === null) return notAuthorized();
	try {
		await assertAccess(deployment.containerRid, req.method === "GET" ? READ : WRITE);
	} catch (error) {
		if (error instanceof AccessDeniedError) return notAuthorized();
		throw error;
	}
	return proxyAs(deployment, url, req);
};

const proxyAs = async (deployment: Deployment, url: URL, req: Request) => {
	const decoded = decodeURIComponent(url.pathname);
	if (decoded.endsWith("/commit")) {
		if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
		const container = containers.find(
			(entry) => entry.rid === deployment.containerRid,
		);
		if (!container?.repositoryRid)
			return json({ ok: false, error: "Repository not found" }, { status: 404 });
		return commitFile(
			container.repositoryRid,
			deployment.branch || defaultBranch,
			(await req.json()) as Record<string, unknown>,
		);
	}
	if (decoded.endsWith("/save")) {
		if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
		const container = containers.find((entry) => entry.rid === deployment.containerRid);
		if (!container?.repositoryRid)
			return json({ ok: false, error: "Repository not found" }, { status: 404 });
		return saveNotebook(
			container,
			deployment.branch || defaultBranch,
			(await req.json()) as Record<string, unknown>,
		);
	}
	const execute = decoded.endsWith("/execute");
	if (execute) {
		if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
		const container = containers.find(
			(entry) => entry.rid === deployment.containerRid,
		);
		if (!container?.repositoryRid)
			return json({ ok: false, stdout: "", error: "Repository not found" }, { status: 404 });
		const input = (await req.json()) as {
			code?: string;
			cells?: unknown[];
			path?: string;
			contents?: string;
		};
		const refusedCells = Array.isArray(input.cells) ? input.cells : undefined;
		if (!(await ownerMayExecute(deployment)))
			return executionRefused("this workspace owner", refusedCells);
		if (!codeExecutionAllowed()) return executionRefused("your account", refusedCells);
		if (Array.isArray(input.cells) || typeof input.path !== "string") {
			const cells = Array.isArray(input.cells)
				? input.cells.map(String)
				: [String(input.code ?? "")];
			const result = await runNotebook({
				cells,
				repoFiles: filesAt(
					container.repositoryRid,
					workspaceBranch(container.repositoryRid, deployment.branch),
				),
				outputParent: outputParentOf(container),
			});
			if (Array.isArray(input.cells)) return json(result);
			return json({ ...result.cells[0], published: result.published });
		}
		return json(
			await runFile(
				container.repositoryRid,
				input.path,
				input.contents,
				deployment.branch,
			),
		);
	}
	if (req.method !== "GET") return new Response("method not allowed", { status: 405 });
	return new Response(runtimeHtml(deployment), {
		headers: { "content-type": "text/html; charset=utf-8" },
	});
};

const svc: Service = {
	name: "code-workspaces",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		const origin = loopbackSwap(url.origin);

		const deploy = (
			container: Container,
			branch: string,
			versionId: string | null,
			externalId: string | null,
		) => {
			const deploymentRid = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
			const token = crypto.randomUUID().replaceAll("-", "");
			const deployment: Deployment = {
				deploymentRid,
				containerRid: container.rid,
				branch,
				versionId,
				externalId,
				status: "RUNNING",
				sessionToken: token,
				url: `${origin}${prefix}/containers/${encodeURIComponent(container.rid)}/proxy/${encodeURIComponent(deploymentRid)}?session_token=${token}`,
				createdBy: me.id,
				createdAt: now(),
			};
			deployments.push(deployment);
			saveDeployments();
			return deployment;
		};

		const terminal =
			/^\/deployments\/([^/]+)\/terminal\/execute-command$/.exec(rest);
		if (terminal) {
			if (method !== "POST") return undefined;
			const rid = decodeURIComponent(terminal[1]);
			const deployment = deployments.find((entry) => entry.deploymentRid === rid);
			if (!deployment) return deploymentNotFound(rid);
			await assertAccess(deployment.containerRid, WRITE);
			if (!(await ownerMayExecute(deployment))) return executionRefused("this workspace owner");
			if (!codeExecutionAllowed()) return executionRefused("your account");
			return executeTerminalCommand(deployment, await body());
		}

		const deploymentRoute = /^\/deployments\/([^/]+)(?:\/(.*))?$/.exec(rest);
		if (deploymentRoute && deploymentRoute[2] !== "status") {
			const rid = decodeURIComponent(deploymentRoute[1]);
			const action = deploymentRoute[2];
			if (action && !["pause", "session", "refresh-backing-repositories", "feature-flags", "lineage", "live-deployments", "startup-event/latest", "path-statuses"].includes(action)) return undefined;
			const deployment = deployments.find((item) => item.deploymentRid === rid);
			if (!deployment) return deploymentNotFound(rid);
			if (method === "GET") await assertAccess(deployment.containerRid);
			else await requireWrite(deployment.containerRid);
			const container = containers.find((item) => item.rid === deployment.containerRid);
			if (method === "GET" && !action) return json({ ...deploymentStatusOf(deployment), branch: deployment.branch, versionId: deployment.versionId, createdAt: deployment.createdAt });
			if (method === "DELETE" && !action) {
				deployments.splice(deployments.indexOf(deployment), 1);
				await saveDeployments();
				return empty();
			}
			if (method === "POST" && action === "pause") {
				if (deployment.status === "RUNNING") deployment.pausedAt = now();
				deployment.status = "PAUSED";
				await saveDeployments();
				return empty();
			}
			if (action === "session") {
				if (method === "POST") {
					const input = await body();
					if (!input || typeof input !== "object" || Array.isArray(input)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
					deployment.session = { ...deployment.session, ...input };
					await saveDeployments();
					return empty();
				}
				if (method === "GET") return json({ ...(deployment.session ?? {}), deploymentRid: rid });
			}
			if (method === "POST" && action === "refresh-backing-repositories") {
				deployment.backingRepositoryRids = container?.repositoryRid ? repositoryInfo(container.repositoryRid)?.backing ?? [] : [];
				deployment.refreshCount = (deployment.refreshCount ?? 0) + 1;
				await saveDeployments();
				return json({ backingRepositoryRids: deployment.backingRepositoryRids, refreshCount: deployment.refreshCount });
			}
			if (method !== "GET") return undefined;
			if (action === "feature-flags") return json({ notebook: container?.kind === "JUPYTER", codeRepository: Boolean(container?.repositoryRid), paused: deployment.status === "PAUSED" });
			if (action === "lineage") return json({ deploymentRid: rid, containerRid: deployment.containerRid, repositoryRid: container?.repositoryRid ?? null, versionId: deployment.versionId, branch: deployment.branch });
			if (action === "live-deployments") return json({ deployments: deployments.filter((item) => item.containerRid === deployment.containerRid && item.status === "RUNNING").map(deploymentStatusOf) });
			if (action === "startup-event/latest") return json({ deploymentRid: rid, containerRid: deployment.containerRid, timestamp: deployment.createdAt, status: deployment.status });
			if (action === "path-statuses") {
				const paths = url.searchParams.getAll("paths");
				const files = container?.repositoryRid ? filesAt(container.repositoryRid, deployment.branch) : new Map();
				return json({ statuses: Object.fromEntries(paths.map((path) => [path, { exists: files.has(path), status: files.has(path) ? "AVAILABLE" : "NOT_FOUND" }])) });
			}
			return undefined;
		}

		const deploymentStatus = /^\/deployments\/([^/]+)\/status$/.exec(rest);
		if (deploymentStatus) {
			if (method !== "GET") return undefined;
			const rid = decodeURIComponent(deploymentStatus[1]);
			const deployment = deployments.find((d) => d.deploymentRid === rid);
			if (!deployment) return deploymentNotFound(rid);
			return json(deploymentStatusOf(deployment));
		}

		if (rest === "/containers") {
			if (method !== "POST") return undefined;
			const req = (await body()) as Record<string, any>;
			const stamp = now();
			const created: Container = {
				rid: `ri.foundry-container-service.main.container.${crypto.randomUUID()}`,
				name: req?.name ?? "workspace",
				kind: String(req?.type ?? req?.imageType ?? "JUPYTER").toUpperCase(),
				repositoryRid: req?.repositoryRid ?? null,
				projectRid: req?.projectRid ?? req?.parentRid ?? null,
				license: req?.licenseRid ? { rid: req.licenseRid } : (req?.license ?? null),
				createdBy: me.id,
				createdAt: stamp,
				updatedAt: stamp,
				spec: req,
			};
			containers.push(created);
			saveContainers();
			resources.push({
				rid: created.rid,
				name: created.name,
				type: "container",
				parent: req?.parentRid ?? created.projectRid,
				createdBy: created.createdBy,
				createdAt: stamp,
				updatedAt: stamp,
			});
			return json(containerOf(created));
		}

		if (rest === "/containers/agent-deployment") {
			if (method !== "POST") return undefined;
			const req = (await body()) as Record<string, any>;
			const target = containers.find((c) => c.rid === req?.containerRid);
			if (!target) return notFound(req?.containerRid ?? "");
			return json(deploy(target, defaultBranch, null, null));
		}

		if (rest === "/containers/external-deployments") {
			if (method !== "GET") return undefined;
			const id = url.searchParams.get("externalAttributionId");
			return json({
				deploymentRids: deployments.filter(
					(d) => d.externalId !== null && (id === null || d.externalId === id),
				).map((d) => d.deploymentRid),
			});
		}

		if (rest === "/containers/importResourceProfile") {
			if (method !== "POST") return undefined;
			const request = await body();
			if (!request?.projectRid || !request?.containerProfileName)
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			const size = String(request.containerProfileName).toUpperCase();
			const cpu = size.includes("LARGE") ? 8 : size.includes("MEDIUM") ? 4 : 2;
			await kvSet("code-workspaces", `profile:${request.projectRid}`, { cpu, memoryGb: cpu * 4, gpu: 0, containerProfileName: request.containerProfileName });
			return empty();
		}

		const byRepo = /^\/containers\/repository\/([^/]+)$/.exec(rest);
		if (byRepo) {
			if (method !== "GET") return undefined;
			const repo = decodeURIComponent(byRepo[1]);
			return json({
				containers: containers.filter((c) => c.repositoryRid === repo).map(containerOf),
			});
		}

		const constraints =
			/^\/containers\/projects\/([^/]+)\/recommended-resource-constraints$/.exec(
				rest,
			);
		if (constraints) {
			if (method !== "GET") return undefined;
			return json(await kvGet("code-workspaces", `profile:${decodeURIComponent(constraints[1])}`) ?? { cpu: 1, memoryGb: 4, gpu: 0 });
		}

		const m = /^\/containers\/([^/]+)(\/.*)?$/.exec(rest);
		if (!m) return undefined;
		const rid = decodeURIComponent(m[1]);
		const sub = m[2] ?? "";
		const container = containers.find((c) => c.rid === rid);

		if (!container) return notFound(rid);

		if (sub === "")
			return method === "GET" ? containerResponse(container) : undefined;

		if (sub === "/license") {
			if (method !== "PUT") return undefined;
			const input = await body();
			if (typeof input?.licenseRid !== "string" || !input.licenseRid)
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			container.license = { rid: input.licenseRid };
			container.updatedAt = now();
			await saveContainers();
			return containerResponse(container);
		}

		if (sub === "/versions") {
			const mine = versions.filter((v) => v.containerRid === rid);
			if (method === "GET") {
				const branch = url.searchParams.get("branch");
				return json(
					page(
						"versions",
						(branch ? mine.filter((v) => v.branch === branch) : mine)
							.map(versionOf)
							.reverse(),
						url,
					),
				);
			}
			if (method !== "POST") return undefined;
			const req = (await body()) as Record<string, any>;
			const created: Version = {
				versionId: crypto.randomUUID(),
				containerRid: rid,
				branch: req?.branch ?? defaultBranch,
				createdBy: me.id,
				createdAt: now(),
				spec: req,
			};
			versions.push(created);
			container.updatedAt = created.createdAt;
			saveVersions();
			saveContainers();
			return json(versionOf(created));
		}

		const version = /^\/versions\/([^/]+)$/.exec(sub);
		if (version) {
			if (method !== "GET") return undefined;
			const found = versions.find(
				(v) =>
					v.containerRid === rid &&
					v.versionId === decodeURIComponent(version[1]),
			);
			if (!found)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Default:NotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { containerRid: rid },
					},
					{ status: 404 },
				);
			return json({ ...versionOf(found), version: versionOf(found) });
		}

		if (sub === "/deployments") {
			if (method === "GET") {
				const branch = url.searchParams.get("branch");
				return json(
					page(
						"deployments",
						deployments
							.filter(
								(d) => d.containerRid === rid && (!branch || d.branch === branch),
							)
							.map(visibleDeployment),
						url,
					),
				);
			}
			if (method !== "POST") return undefined;
			const branch = url.searchParams.get("branch") ?? defaultBranch;
			return json(
				deploy(
					container,
					branch,
					url.searchParams.get("versionId"),
					url.searchParams.get("externalId"),
				),
			);
		}

		if (sub === "/external-deployments") {
			if (method !== "GET") return undefined;
			const externalId = url.searchParams.get("externalId");
			return json(
				page(
					"deployments",
					deployments
						.filter(
							(d) =>
								d.containerRid === rid &&
								d.externalId !== null &&
								(!externalId || d.externalId === externalId),
						)
						.map(visibleDeployment),
					url,
				),
			);
		}

		if (/^\/checkpoints\/[^/]+$/.test(sub)) {
			if (method !== "GET") return undefined;
			const checkpointType = decodeURIComponent(sub.slice("/checkpoints/".length));
			const records = await pg`select r.record, c.config from checkpoint_records r left join checkpoint_configs c on c.rid = r.record->>'checkpointConfigRid' order by r.seq desc`;
			const externalId = url.searchParams.get("externalId");
			const values = records.filter(({ record, config }) =>
				(hasType(config ?? record, checkpointType)) &&
				(!externalId || record.externalId === externalId) &&
				(record.containerRid === rid || record.checkpointedItemIds?.some((item: unknown) => item === rid || (item as { checkpointedResourceRid?: string })?.checkpointedResourceRid === rid))
			).map(row => row.record);
			return json(page("checkpoints", values, url));
		}

		return undefined;
	},
};

export default svc;
