import { kvGet, kvSet, pg, transaction } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { defaultBranchOf, filesAt } from "../lib/code-repo";
import { safeRegex } from "../lib/safe-regex";
import { json, type Service } from "../router";
import { containers, deployments } from "./code-workspaces";

type Files = Record<string, string>;
const prefix = "/foundry-container-service/api/deployments";
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "FoundryContainerService:FileNotFound" }, 404);
const conflict = () => json({ errorCode: "CONFLICT", errorName: "FoundryContainerService:FileExists" }, 409);
const validPath = (path: unknown): path is string => typeof path === "string" && path.length > 0 && !path.startsWith("/") && !path.split("/").some((segment) => !segment || segment === "." || segment === "..") && !path.includes("\\") && !path.includes("\0");
const decode = (value: string) => Buffer.from(value, "base64");
const isCode = (path: string) => /\.(py|ipynb|r|sql|js|ts|sh|java|scala)$/i.test(path);
const isAsyncOrTemporary = (path: string) => path.startsWith("data-checkpoint/") || path.startsWith("data-tmp/");
const metadata = (files: Files, path: string) => ({ path, sizeBytes: decode(files[path]).length });

const svc: Service = {
	name: "deployment-files",
	prefix,
	handle: async ({ path, method, req, url, body }) => {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/files(?:\/(.*))?$/);
		if (!match) return;
		const [, rid, tail = ""] = match;
		const deployment = deployments.find((item) => item.deploymentRid === rid);
		const container = containers.find((item) => item.rid === deployment?.containerRid);
		if (!deployment || !container) return missing();
		await assertAccess(container.rid, method === "GET" || tail === "move-dry-run" || tail.startsWith("search/") ? READ : WRITE);
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`deployment-files:${rid}`}))`;
			const stored = await kvGet<Files>("deployment-files", rid);
			const files: Files = Object.assign(Object.create(null), stored ?? (container.repositoryRid ? Object.fromEntries([...filesAt(container.repositoryRid, deployment.branch || defaultBranchOf(container.repositoryRid))].map(([name, content]) => [name, Buffer.from(content).toString("base64")])) : {}));
			if (!stored) await kvSet("deployment-files", rid, files);
			if (tail.startsWith("contents/")) {
				const name = decodeURIComponent(tail.slice(9));
				if (!validPath(name)) return invalid();
				if (method === "POST") {
					if (url.searchParams.get("doNotOverride") === "true" && Object.hasOwn(files, name)) return conflict();
					files[name] = Buffer.from(await req.arrayBuffer()).toString("base64");
					await kvSet("deployment-files", rid, files);
					return new Response(null, { status: 204 });
				}
				if (!Object.hasOwn(files, name)) return missing();
				if (method === "GET") return new Response(decode(files[name]), { headers: { "content-type": "application/octet-stream" } });
				if (method !== "DELETE") return;
				delete files[name];
				await kvSet("deployment-files", rid, files);
				return new Response(null, { status: 204 });
			}
			if ((tail === "move" || tail === "move-dry-run") && method === "POST") {
				const input = await body();
				const moves = input?.moves ?? (input?.sourcePath ? [input] : undefined);
				if (!Array.isArray(moves) || !moves.length || moves.some((move) => !validPath(move?.sourcePath) || !validPath(move?.destinationPath))) return invalid();
				const sources = new Set<string>();
				const targets = new Set<string>();
				for (const move of moves) {
					if (!Object.hasOwn(files, move.sourcePath)) return missing();
					if (sources.has(move.sourcePath) || targets.has(move.destinationPath) || Object.hasOwn(files, move.destinationPath)) return conflict();
					sources.add(move.sourcePath);
					targets.add(move.destinationPath);
				}
				if (tail === "move") {
					for (const move of moves) {
						files[move.destinationPath] = files[move.sourcePath];
						delete files[move.sourcePath];
					}
					await kvSet("deployment-files", rid, files);
				}
				return json({ moves: moves.map(({ sourcePath, destinationPath }) => ({ sourcePath, destinationPath })) });
			}
			if (tail.startsWith("search/") && method === "POST") {
				const name = decodeURIComponent(tail.slice(7));
				if (!validPath(name)) return invalid();
				if (!Object.hasOwn(files, name)) return missing();
				const input = await body();
				if (typeof input?.query !== "string" || !input.query) return invalid();
				const matches = decode(files[name]).toString("utf8").split("\n").flatMap((line, index) => {
					const column = (input.caseSensitive ? line : line.toLowerCase()).indexOf(input.caseSensitive ? input.query : input.query.toLowerCase());
					return column < 0 ? [] : [{ lineNumber: index + 1, column: column + 1, line }];
				});
				return json({ matches });
			}
			if (method !== "GET") return;
			const names = Object.keys(files).sort();
			if (!tail) {
				const paths = url.searchParams.getAll("paths");
				const requested = paths.length ? names.filter((name) => paths.includes(name)) : names;
				return json({ files: Object.fromEntries(requested.map((name) => [name, metadata(files, name)])) });
			}
			if (tail === "list") {
				const longest = Math.max(0, ...names.map((name) => name.length));
				const regex = safeRegex(url.searchParams.get("regex") ?? "", undefined, longest);
				if (!regex) return invalid();
				return json({ paths: names.filter((name) => regex.test(name)) });
			}
			if (tail !== "code-files-in-data-directories" && tail !== "data-files-in-synchronous-checkpoint") return;
			const limit = Number(url.searchParams.get("limit") ?? 100);
			const offset = Number(url.searchParams.get("pageToken") ?? 0);
			if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isInteger(offset) || offset < 0) return invalid();
			const code = tail === "code-files-in-data-directories";
			const selected = names.filter((name) => code ? (isAsyncOrTemporary(name) || name.startsWith("data/")) && isCode(name) : !isAsyncOrTemporary(name) && !isCode(name));
			const page = selected.slice(offset, offset + limit);
			return json({ [code ? "codeFiles" : "dataFiles"]: page, nextPageToken: offset + limit < selected.length ? String(offset + limit) : null });
		});
	},
};
export default svc;
