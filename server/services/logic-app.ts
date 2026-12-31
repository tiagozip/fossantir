import { authorize, governedRid, READ } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { type Execution, executions } from "./_logic-execution-store";

const visibleExecutions = async (candidates: Execution[]) => {
	const user = currentUser();
	const decisions = new Map<string, boolean>();
	const out: Execution[] = [];
	for (const exec of candidates) {
		if (exec.userId === user.id || user.isAdmin) {
			out.push(exec);
			continue;
		}
		if (!exec.logicRid || exec.logicRid === "draft" || !governedRid(exec.logicRid)) continue;
		if (!decisions.has(exec.logicRid))
			decisions.set(exec.logicRid, (await authorize(exec.logicRid, READ)).allowed);
		if (decisions.get(exec.logicRid)) out.push(exec);
	}
	return out;
};

const svc: Service = {
	name: "logic-app-executions",
	prefix: "/eddie-logic-executor/api",
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;

		const rest = path.slice("/eddie-logic-executor/api".length);

		if (
			rest.startsWith("/telemetry/") &&
			(rest.includes("/get-executions-page-for-function/") ||
				rest.includes("/get-executions-page-for-function-and-current-user/") ||
				rest.endsWith("/get-executions-page-for-function"))
		) {
			const parts = rest.split("/").filter(Boolean);
			const functionId = decodeURIComponent(
				(parts.at(-1) === "get-executions-page-for-function" ? parts.at(-2) : parts.at(-1)) ?? "",
			);
			const logicRid = decodeURIComponent(
				parts.at(-1) === "get-executions-page-for-function" ? (parts.at(-3) ?? "") : (parts.at(-2) ?? ""),
			);
			const req = (await body()) as any;

			const descending = req.direction !== "TIMESTAMP_ASCENDING";
			const candidates = executions.filter((e) => e.logicRid === logicRid && e.functionId === functionId &&
				(!rest.includes("get-executions-page-for-function-and-current-user") || e.userId === currentUser().id));
			const ordered = (await visibleExecutions(candidates)).sort((x, y) =>
				descending
					? y.executionStartTimestamp.localeCompare(x.executionStartTimestamp)
					: x.executionStartTimestamp.localeCompare(y.executionStartTimestamp),
			);
			let filtered = ordered;
			if (req.startPoint?.executionStartTimestamp) {
				const start = req.startPoint.executionStartTimestamp;
				filtered = ordered.filter((e) =>
					descending
						? e.executionStartTimestamp <= start
						: e.executionStartTimestamp >= start,
				);
			} else if (req.startPoint?.executionId) {
				const index = ordered.findIndex(
					(e) => e.executionId === req.startPoint.executionId,
				);
				if (index !== -1) filtered = ordered.slice(index + 1);
			}

			const pageSize = req.pageSize || 50;
			const page = filtered.slice(0, pageSize);
			return json({
				executions: page.map((exec) => ({
					executionId: exec.executionId,
					versionId: exec.versionId,
					executionStartTimestamp: exec.executionStartTimestamp,
					executionEndTimestamp: exec.executionEndTimestamp,
					executingNodeId: null,
					userId: exec.userId ?? null,
					callerRid: exec.callerRid ?? null,
					globalBranchRid: null,
					logicExecutionScope: { type: "project", project: {} },
				})),
			});
		}

		if (rest === "/telemetry/get-execution-metadata-batch") {
			const req = (await body()) as { executionIds?: string[] };
			const executionMetadata: Record<string, any> = {};
			const found = await visibleExecutions(executions.filter((e) => req.executionIds?.includes(e.executionId)));
			for (const id of req.executionIds ?? []) {
				const exec = found.find((e) => e.executionId === id);
				if (!exec) continue;
				executionMetadata[id] = {
					logicRid: exec.logicRid,
					versionId: exec.versionId,
					functionId: exec.functionId,
					executingNodeId: null,
					userId: exec.userId ?? null,
					callerRid: exec.callerRid ?? null,
					globalBranchRid: null,
					logicExecutionScope: { type: "project", project: {} },
					executionStartTimestamp: exec.executionStartTimestamp,
					executionEndTimestamp: exec.executionEndTimestamp,
				};
			}
			return json({ executionMetadata });
		}

		if (rest === "/telemetry/get-execution-details-batch") {
			const req = (await body()) as { executionIds?: string[] };
			const executionDetails: Record<string, any> = {};
			const found = await visibleExecutions(executions.filter((e) => req.executionIds?.includes(e.executionId)));
			for (const id of req.executionIds ?? []) {
				const exec = found.find((e) => e.executionId === id);
				if (!exec) continue;
				executionDetails[id] = {
					debugMessages: exec.debugMessages,
					arguments: exec.arguments,
				};
			}
			return json({ executionDetails });
		}

		if (rest.startsWith("/telemetry/get-debug-messages-page/")) {
			const executionId = rest.split("/").pop();
			const exec = (await visibleExecutions(executions.filter((e) => e.executionId === executionId)))[0];
			if (!exec) return json({ messages: [] });
			const req = (await body()) as any;
			const offset = Math.max(0, Number(req.pageToken) || 0);
			const size = Math.max(1, Math.min(1000, Number(req.pageSize) || 50));
			return json({ messages: exec.debugMessages.slice(offset, offset + size) });
		}

		return undefined;
	},
};

export default svc;
