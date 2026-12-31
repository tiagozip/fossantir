import type { ServerWebSocket } from "bun";
import { assertAccess, WRITE } from "../lib/access";
import { byRid, scheduleFlush } from "../lib/store";
import { convertWorkbook } from "../lib/workbook";
import { json, type Service } from "../router";
import fusion, { create, fillFromWorkbook } from "./fusion";

const prefix = "/fusion-file-conversion/api";

type Job = {
	documentRid: string;
	totalSheets: number;
	errorName?: string;
};

const jobs = new Map<string, Job>();

const svc: Service = {
	name: "fusion-file-conversion",
	prefix,
	handle: async ({ path, method, url, req }) => {
		const rest = path.slice(prefix.length);
		if (
			[
				"/excel/ping",
				"/excel/import-from-salt",
				"/excel/import-from-salt/v2",
				"/excel/trigger-import-from-salt",
				"/excel/v2/import-from-salt",
				"/excel/v2/trigger-import-from-salt",
			].includes(rest)
		)
			return fusion.handle({ path: `${fusion.prefix}${rest}`, method, url, req, body: () => req.json() });

		if (rest.startsWith("/excel/")) {
			if (method !== "POST") return undefined;
			const filename = url.searchParams.get("filename") ?? "Imported sheet";
			const parent = url.searchParams.get("parent") ?? undefined;
			const name = filename.replace(/\.[^.]+$/, "");

			if (
				rest === "/excel/trigger-import" ||
				rest === "/excel/trigger-import/v2"
			) {
				if (parent) await assertAccess(parent, WRITE);
				const uploadId = crypto.randomUUID();

				const converted = await convertWorkbook(await req.arrayBuffer());
				if ("errorName" in converted) {
					jobs.set(uploadId, {
						documentRid: "",
						totalSheets: 0,
						errorName: converted.errorName,
					});
					return json(uploadId);
				}
				const rid = create(name, parent);
				const resource = byRid(rid);
				if (resource) {
					resource.markings = [...new Set(url.searchParams.getAll("markings"))];
					scheduleFlush();
				}
				await fillFromWorkbook(rid, converted.sheets);

				jobs.set(uploadId, {
					documentRid: rid,
					totalSheets: converted.sheets.length,
				});

				return json(uploadId);
			}
		}

		return undefined;
	},
};

export const fusionFileConversionSocket = {
	open(socket: ServerWebSocket<{ uploadId: string }>) {
		const job = jobs.get(socket.data.uploadId);
		if (!job) {
			socket.close();
			return;
		}

		if (job.errorName) {
			socket.send(
				JSON.stringify({
					type: "importFailed",
					importFailed: { errorMessage: job.errorName },
				}),
			);
			socket.close();
			return;
		}

		socket.send(
			JSON.stringify({
				type: "totalSheets",
				totalSheets: { totalSheets: job.totalSheets },
			}),
		);

		socket.send(
			JSON.stringify({
				type: "completedSheets",
				completedSheets: { sheets: job.totalSheets },
			}),
		);

		socket.send(
			JSON.stringify({
				type: "importCompleted",
				importCompleted: { documentRid: job.documentRid },
			}),
		);

		socket.close();
	},
	message() {},
};

export default svc;
