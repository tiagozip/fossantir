import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { migrate, pg } from "../db";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

const prefix = "/code-environment-executor/api";
const root =
	process.env.FOSSANTIR_CODE_ENV_DIR ?? join(tmpdir(), "fossantir-code-env");
const sessionsDir = join(root, "sessions");
const binDir = join(root, "bin");
const mode = process.env.FOSSANTIR_CODE_EXECUTION ?? "admin";
const timeoutMs = Number(process.env.FOSSANTIR_CODE_TIMEOUT_MS ?? 60000);
const idleMs = Number(process.env.FOSSANTIR_CODE_SESSION_IDLE_MS ?? 3600000);
const outputLimit = 1048576;
const maxFileBytes = 104857600;
const maxListed = 10000;
const idPattern =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const python = process.env.FOSSANTIR_CODE_PYTHON ?? "python3";

const mediaTypes: Record<string, string> = {
	txt: "TEXT_PLAIN",
	md: "TEXT_PLAIN",
	html: "TEXT_PLAIN",
	py: "TEXT_X_PYTHON",
	csv: "TEXT_CSV",
	json: "APPLICATION_JSON",
	pdf: "APPLICATION_PDF",
	png: "IMAGE_PNG",
	jpg: "IMAGE_JPEG",
	jpeg: "IMAGE_JPEG",
};

const fail = (status: number, errorCode: string, errorName: string) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status },
	);
const sessionMissing = () =>
	fail(404, "NOT_FOUND", "CodeEnvironmentExecutor:SessionNotFound");
const badRequest = (name: string) =>
	fail(400, "INVALID_ARGUMENT", `CodeEnvironmentExecutor:${name}`);

const ensureRuntime = () => {
	mkdirSync(sessionsDir, { recursive: true });
	mkdirSync(binDir, { recursive: true });
	const wrapper = join(binDir, "python3-warmed-daemon");
	writeFileSync(wrapper, `#!/bin/sh\nexec ${python} "$@"\n`, { mode: 0o755 });
};

const sessionPath = (fsId: unknown) =>
	typeof fsId === "string" && idPattern.test(fsId)
		? join(sessionsDir, fsId)
		: undefined;

const liveSession = async (fsId: unknown) => {
	const dir = sessionPath(fsId);
	if (!dir || !existsSync(dir)) return undefined;
	await migrate();
	const rows = await pg`select fs_id from code_executor_sessions where fs_id = ${fsId as string} and user_id = ${currentUser().id}`;
	return rows.length ? dir : undefined;
};

const touch = (dir: string) => {
	const time = new Date();
	utimesSync(dir, time, time);
};

const insideRoot = (dir: string, path: string) => {
	const rel = relative(dir, path);
	return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
};

const safePath = (dir: string, path: unknown) => {
	if (typeof path !== "string" || path === "" || path.includes("\0"))
		return undefined;
	const target = resolve(dir, path);
	return insideRoot(dir, target) ? target : undefined;
};

const realInside = (dir: string, target: string) => {
	try {
		const base = realpathSync(dir);
		const real = realpathSync(target);
		return real === base || insideRoot(base, real);
	} catch {
		return false;
	}
};

const mediaTypeOf = (path: string) =>
	mediaTypes[path.split(".").pop()?.toLowerCase() ?? ""] ??
	"APPLICATION_OCTET_STREAM";

const listFiles = (dir: string) => {
	const files: Record<string, { sizeBytes: number; mediaType: string }> = {};
	const walk = (current: string) => {
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			if (Object.keys(files).length >= maxListed) return;
			const full = join(current, entry.name);
			if (entry.isDirectory()) walk(full);
			if (!entry.isFile()) continue;
			const path = relative(dir, full).split(sep).join("/");
			files[path] = {
				sizeBytes: statSync(full).size,
				mediaType: mediaTypeOf(path),
			};
		}
	};
	walk(dir);
	return files;
};

const collect = async (stream: ReadableStream<Uint8Array>) => {
	const chunks: Uint8Array[] = [];
	let size = 0;
	let exceeded = false;
	for await (const chunk of stream) {
		if (size >= outputLimit) {
			exceeded = true;
			continue;
		}
		const room = outputLimit - size;
		const piece = chunk.length > room ? chunk.subarray(0, room) : chunk;
		if (piece.length < chunk.length) exceeded = true;
		chunks.push(piece);
		size += piece.length;
	}
	return {
		text: Buffer.concat(chunks).toString("utf8"),
		exceeded,
	};
};

const run = async (dir: string, command: string) => {
	ensureRuntime();
	const process_ = Bun.spawn(["bash", "-c", command], {
		cwd: dir,
		env: {
			PATH: `${binDir}:${process.env.PATH ?? "/usr/bin:/bin"}`,
			HOME: dir,
			TMPDIR: dir,
			LANG: "C.UTF-8",
			PYTHONDONTWRITEBYTECODE: "1",
			PYTHONUNBUFFERED: "1",
		},
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
		detached: true,
	});
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		try {
			process.kill(-process_.pid, "SIGKILL");
		} catch {
			process_.kill("SIGKILL");
		}
	}, timeoutMs);
	const [out, err, exitCode] = await Promise.all([
		collect(process_.stdout),
		collect(process_.stderr),
		process_.exited,
	]);
	clearTimeout(timer);
	try {
		process.kill(-process_.pid, "SIGKILL");
	} catch {}
	const violations = [
		...(out.exceeded ? [{ type: "stdoutTooLarge" }] : []),
		...(err.exceeded ? [{ type: "stderrTooLarge" }] : []),
	];
	const executeResult = timedOut
		? { type: "failed", failed: { type: "timedOut", timedOut: {} } }
		: violations.length > 0
			? {
					type: "failed",
					failed: {
						type: "outputLimitsExceeded",
						outputLimitsExceeded: { violations },
					},
				}
			: { type: "success", success: {} };
	return {
		executeOutput: {
			commandOutput: {
				stdout: out.text,
				stderr: err.text,
				exitCode: timedOut ? 124 : exitCode,
			},
			executeResult,
		},
	};
};

const sweep = async () => {
	if (!existsSync(sessionsDir)) return;
	for (const name of readdirSync(sessionsDir)) {
		const dir = join(sessionsDir, name);
		try {
			if (Date.now() - lstatSync(dir).mtimeMs > idleMs && idPattern.test(name)) {
				await migrate();
				await pg`delete from code_executor_sessions where fs_id = ${name}`;
				rmSync(dir, { recursive: true, force: true });
			}
		} catch {}
	}
};

const swept = setInterval(sweep, 300000);
swept.unref();

const allowed = () =>
	mode === "all" || (mode === "admin" && currentUser().isAdmin);

const commandOf = (body: any) => {
	const command = body?.command;
	if (command?.type === "bash" && typeof command.bash?.command === "string")
		return command.bash.command as string;
	return typeof command === "string" ? command : undefined;
};

const stateful = async (body: any) => {
	const dir = await liveSession(body?.fsId);
	if (!dir) return sessionMissing();
	const command = commandOf(body);
	if (!command) return badRequest("InvalidCommand");
	touch(dir);
	const result = await run(dir, command);
	touch(dir);
	return json(result);
};

type StagedFile = { path: string; target: string; bytes: Buffer };

const stagedFiles = (dir: string, files: unknown): StagedFile[] | undefined => {
	if (files == null) return [];
	if (!Array.isArray(files)) return undefined;
	const staged: StagedFile[] = [];
	for (const file of files) {
		const { path, content } = file?.fullFile ?? {};
		const target = safePath(dir, path);
		if (!target || typeof content?.binary !== "string") return undefined;
		const bytes = Buffer.from(content.binary, "base64");
		if (bytes.length > maxFileBytes) return undefined;
		staged.push({ path: relative(dir, target).split(sep).join("/"), target, bytes });
	}
	return staged;
};

const writtenFiles = (dir: string, staged: StagedFile[]) => {
	const before = new Map(staged.map((file) => [file.path, file.bytes]));
	const files: unknown[] = [];
	let total = 0;
	for (const [path, { sizeBytes, mediaType }] of Object.entries(listFiles(dir))) {
		if (path.split("/").some((part) => part.startsWith("."))) continue;
		if (total + sizeBytes > maxFileBytes) continue;
		const bytes = readFileSync(join(dir, path));
		if (before.get(path)?.equals(bytes)) continue;
		total += sizeBytes;
		files.push({ type: "fullFile", fullFile: { path, mediaType, content: { type: "binary", binary: bytes.toString("base64") } } });
	}
	return files;
};

const stateless = async (body: any, returnsFiles: boolean) => {
	const command = commandOf(body);
	if (!command) return badRequest("InvalidCommand");
	const fsId = crypto.randomUUID();
	const dir = join(sessionsDir, fsId);
	mkdirSync(dir, { recursive: true });
	try {
		if (!returnsFiles) return json(await run(dir, command));
		const staged = stagedFiles(dir, body?.files);
		if (!staged) return badRequest("InvalidFiles");
		for (const { target, bytes } of staged) {
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, bytes);
		}
		const result = await run(dir, command);
		return json({ ...result, files: writtenFiles(dir, staged) });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

const filesRoute = async (ctx: Ctx, fsId: string) => {
	const dir = await liveSession(fsId);
	if (!dir) return sessionMissing();
	touch(dir);
	if (ctx.method === "GET") return json({ files: listFiles(dir) });
	if (ctx.method === "POST") {
		const paths: unknown[] = (await ctx.body())?.paths ?? [];
		const files: { path: string; content: { type: string; binary: string } }[] =
			[];
		for (const path of paths) {
			const target = safePath(dir, path);
			if (!target || !realInside(dir, target)) continue;
			try {
				if (!statSync(target).isFile()) continue;
				files.push({
					path: path as string,
					content: {
						type: "binary",
						binary: readFileSync(target).toString("base64"),
					},
				});
			} catch {}
		}
		return json({ files });
	}
	if (ctx.method === "PUT") {
		const target = safePath(dir, ctx.url.searchParams.get("path"));
		if (!target) return badRequest("InvalidPath");
		const data = Buffer.from(await ctx.req.arrayBuffer());
		if (data.length > maxFileBytes) return badRequest("FileTooLarge");
		const parent = dirname(target);
		mkdirSync(parent, { recursive: true });
		if (!realInside(dir, parent)) return badRequest("InvalidPath");
		try {
			if (lstatSync(target).isSymbolicLink()) rmSync(target);
		} catch {}
		writeFileSync(target, data);
		return new Response(null, { status: 204 });
	}
	return undefined;
};

const svc: Service = {
	name: "code-environment-executor",
	prefix,
	handle: async (ctx) => {
		const rest = ctx.path.slice(prefix.length);
		if (!rest.startsWith("/executor")) return undefined;
		if (!allowed())
			return fail(
				403,
				"PERMISSION_DENIED",
				"Default:PermissionDenied",
			);
		const route = rest.slice("/executor".length);

		if (ctx.method === "POST" && route === "/session") {
			ensureRuntime();
			const fsId = crypto.randomUUID();
			mkdirSync(join(sessionsDir, fsId), { recursive: true });
			await migrate();
			await pg`insert into code_executor_sessions (fs_id, user_id) values (${fsId}, ${currentUser().id})`;
			return json({ fsId });
		}
		if (ctx.method === "POST" && route === "/session/execute")
			return stateful(await ctx.body());
		if (
			ctx.method === "POST" &&
			(route === "/execute" || route === "/v2/execute")
		)
			return stateless(await ctx.body(), route === "/v2/execute");
		if (
			ctx.method === "POST" &&
			(route === "/session/delete" || route === "/session/hard-delete")
		) {
			const body = await ctx.body();
			const fsId = typeof body === "string" ? body : body?.fsId;
			const dir = await liveSession(fsId);
			if (dir) {
				await pg`delete from code_executor_sessions where fs_id = ${fsId} and user_id = ${currentUser().id}`;
				rmSync(dir, { recursive: true, force: true });
			}
			return new Response(null, { status: 204 });
		}
		const files = route.match(/^\/session\/([^/]+)\/files$/);
		if (files) return filesRoute(ctx, decodeURIComponent(files[1]));
		return undefined;
	},
};

export default svc;
