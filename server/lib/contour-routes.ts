import { json } from "../router";
import { restrictedViewInfo } from "../services/row-level-policy-service-api";
import { assertAccess } from "./access";
import { currentUser } from "./current-user";
import { columnInfo, datasetFields } from "./contour-data";
import {
	aggregateState,
	applyOp,
	compile,
	evaluateDescription,
	frameColumns,
	pivotStates,
	type PlanOps,
	runAggregate,
	runColumnEnumeration,
	runColumnStats,
	runCount,
	viewerResults,
	runState,
	type SetState,
	tableResult,
} from "./contour-engine";
import type { Params } from "./contour-expr";
import {
	bump,
	chainTo,
	cloneRef,
	createRef,
	getRef,
	insertNode,
	newId,
	nodeMetadata,
	type Ref,
	refView,
	removeNode,
	snapshot,
	undoRedoStatus,
} from "./contour-paths";

type Route = {
	method: string;
	segs: string[];
	url: URL;
	body: () => Promise<any>;
};

const notFound = (name: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: name,
			errorInstanceId: newId(),
			parameters: {},
		},
		{ status: 404 },
	);

const unsupported = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:InvalidArgument",
			errorInstanceId: newId(),
			parameters: { message },
		},
		{ status: 400 },
	);

const datasetSetDescription = (rid: string, branch: string) => ({
	type: "initial",
	identifier: `${rid}:${branch}`,
});

const splitIdentifier = (identifier: string) => {
	const at = identifier.indexOf(":");
	return at < 0
		? { rid: identifier, branch: "master" }
		: { rid: identifier.slice(0, at), branch: identifier.slice(at + 1) };
};

type Description = { type: "fossantirPlan"; plan: PlanOps; columns: any[] };

type Described = { description: Description; state: SetState };

const computationOf = (value: any) =>
	value?.computationOverrides && typeof value.computationOverrides === "object"
		? value.computationOverrides
		: value;

const overridesOf = (value: any): Record<string, any> => {
	const overrides = computationOf(value)?.boardStateOverrides;
	return overrides && typeof overrides === "object" && !Array.isArray(overrides)
		? overrides
		: {};
};

const paramsOf = (value: any): Params => {
	const source = computationOf(value);
	const candidate =
		source?.parameterMap ?? source?.parameters ?? value?.parameters;
	const inner = candidate?.parameters ?? candidate;
	return inner && typeof inner === "object" && !Array.isArray(inner)
		? inner
		: {};
};

const described = (plan: PlanOps, state: SetState): Described => ({
	description: {
		type: "fossantirPlan",
		plan,
		columns: frameColumns(state.fields),
	},
	state,
});

const compileDescription = async (plan: PlanOps, params: Params) => {
	const { rid, restrictedViewRid } = plan.root;
	if (restrictedViewRid) {
		const view = restrictedViewInfo(restrictedViewRid);
		if (view?.datasetRid !== rid || view.branchId !== plan.root.branch) return undefined;
		await assertAccess(restrictedViewRid);
	}
	await assertAccess(rid);
	const state = await compile(plan, params);
	return state && described(plan, state);
};

const rootDescription = async (
	description: any,
	params: Params,
	overrides: Record<string, any> = {},
): Promise<Described | undefined> => {
	if (!description) return undefined;
	if (description.type === "fossantirPlan") return compileDescription(description.plan, params);
	if (description.refRid) {
		const upstream = getRef(description.refRid.rid);
		return upstream
			? nodeDescription(
					upstream,
					description.head?.id ?? upstream.head.id,
					overrides,
					params,
				)
			: undefined;
	}
	const ident =
		description.identifier ??
		(description.rid
			? `${description.rid}:${description.branch ?? "master"}`
			: description.restrictedViewRid
				? `${description.restrictedViewRid}:${description.branch ?? "master"}`
				: description.tableRid
					? `${description.tableRid}:${description.branch ?? "master"}`
					: "");
	if (ident) {
		const initial = splitIdentifier(ident);
		const view = restrictedViewInfo(initial.rid);
		const root = view
			? { rid: String(view.datasetRid), branch: String(view.branchId), restrictedViewRid: initial.rid }
			: initial;
		return compileDescription({ root, ops: [] }, params);
	}
	if (description.type && description.type !== "initial") {
		const emptyParent: SetState = {
			plan: { kind: "scan", dataset: "" },
			fields: [],
		};
		const evalState = await evaluateDescription(
			emptyParent,
			description,
			async (desc) => (await rootDescription(desc, params, overrides))?.state,
			params,
		);
		if (!evalState) return undefined;
		const scans =
			evalState.plan.kind === "scan"
				? [evalState.plan.dataset]
				: [];
		const rootRid = scans[0] || "derived";
		return described({ root: { rid: rootRid, branch: "master" }, ops: [] }, evalState);
	}
	return undefined;
};

const passThrough = new Set([
	"starting",
	"custom",
	"table",
	"summary",
	"chart",
	"distribution",
	"heatmap",
	"histogram",
	"timeseries",
	"grid",
	"markdown",
	"regression",
]);

const isBlank = (state: Record<string, any>) => {
	const values = Object.entries(state).filter(
		([key]) => key !== "@type" && key !== "version" && key !== "isDisabled",
	);
	if (!values.length) return true;
	const arrays = values.filter(([, value]) => Array.isArray(value));
	if (arrays.length) return arrays.every(([, value]) => value.length === 0);
	return values.every(
		([, value]) => value === "" || value === null || value === undefined,
	);
};

const columnOps = (
	boardType: string,
	state: any,
): Array<Record<string, any>> => {
	if (boardType === "remove-columns" && state.columns?.length)
		return [{ type: "remove", state }];
	if (boardType === "rename-column" && state.column && state.newName)
		return [{ type: "rename", state }];
	if (boardType === "sort-columns") return [{ type: "sort-columns", state }];
	if (boardType === "rank-filter") return [{ type: "rank-filter", state }];
	if (boardType === "group-by") return [{ type: "group-by", state }];
	if (boardType === "expression") return [{ type: "expression", state }];
	if (boardType === "unpivot") return [{ type: "unpivot", state }];
	if (boardType === "convert-types") return [{ type: "convert-types", state }];
	if (boardType === "find-and-replace")
		return [{ type: "find-and-replace", state }];
	if (boardType === "parse-date") return [{ type: "parse-date", state }];
	if (boardType === "split-column") return [{ type: "split-column", state }];
	if (boardType === "combine-columns")
		return [{ type: "combine-columns", state }];
	if (boardType === "duplicate-columns")
		return [{ type: "duplicate-columns", state }];
	if (boardType === "reorder-columns")
		return [{ type: "reorder-columns", state }];
	if (boardType === "column-editor") return [{ type: "column-editor", state }];
	if (boardType !== "table") return [];
	return (state.transformBoardStates ?? []).flatMap((item: any) => {
		const t = String(item["@type"] ?? "");
		if (t.startsWith("RemoveColumnsBoardState"))
			return item.columns?.length ? [{ type: "remove", state: item }] : [];
		if (t.startsWith("RenameColumnBoardState"))
			return item.column && item.newName
				? [{ type: "rename", state: item }]
				: [];
		if (t.startsWith("FindAndReplaceBoardState"))
			return [{ type: "find-and-replace", state: item }];
		if (t.startsWith("ParseDateBoardState"))
			return [{ type: "parse-date", state: item }];
		if (t.startsWith("SplitColumnBoardState"))
			return [{ type: "split-column", state: item }];
		if (t.startsWith("CombineColumnsBoardState"))
			return [{ type: "combine-columns", state: item }];
		if (t.startsWith("DuplicateColumnsBoardState"))
			return [{ type: "duplicate-columns", state: item }];
		if (t.startsWith("ColumnEditorBoardState"))
			return [{ type: "column-editor", state: item }];
		if (t.startsWith("ExpressionBoardState"))
			return [{ type: "expression", state: item }];
		throw new Error(`table transform ${item["@type"]} is not supported`);
	});
};

const resolveTargetSet = async (
	target: any,
	params: Params,
	overrides: Record<string, any> = {},
): Promise<SetState | undefined> => {
	if (!target) return undefined;
	const found = await rootDescription(target, params, overrides);
	return found?.state;
};

const applyBoard = async (
	current: Described,
	boardType: string,
	state: any,
	params: Params,
	overrides: Record<string, any> = {},
): Promise<Described> => {
	if (!state || state.isDisabled) return current;
	if (
		boardType === "custom" &&
		state.childSetDescription &&
		state.childSetDescription.type !== "parentPlaceholder"
	) {
		const evaluated = await evaluateDescription(
			current.state,
			state.childSetDescription,
			async (desc) => (await rootDescription(desc, params, overrides))?.state,
			params,
			state.externalSetsByName ?? {},
		);
		if (evaluated) {
			return described(current.description.plan, evaluated);
		}
	}
	if (
		boardType === "custom" &&
		state.childSetDescription &&
		!state.customBoardId
	) {
		const nextState = await evaluateDescription(
			current.state,
			state.childSetDescription,
			async () => undefined,
		);
		if (nextState) {
			return described(current.description.plan, nextState);
		}
	}
	const effectiveType =
		state["@type"] === "custom" && state.customBoardId
			? String(state.customBoardId)
			: boardType;
	const effectiveState =
		state["@type"] === "custom" && state.internalState
			? state.internalState
			: state;

	if (
		effectiveType === "unpivot" ||
		effectiveType === "sort-columns" ||
		effectiveType === "rank-filter" ||
		effectiveType === "group-by" ||
		effectiveType === "convert-types" ||
		effectiveType === "reorder-columns" ||
		effectiveType === "join-columns" ||
		effectiveType === "join-rows" ||
		effectiveType === "enrichment" ||
		effectiveType === "curated-join" ||
		effectiveType === "link" ||
		effectiveType === "set-math"
	) {
		if (
			effectiveType === "join-columns" ||
			effectiveType === "enrichment" ||
			effectiveType === "curated-join" ||
			effectiveType === "link"
		) {
			const incomingDesc =
				effectiveState.incomingSetDescription ??
				effectiveState.target ??
				state.externalSetsByName?.incomingSetDescription;
			if (!incomingDesc) return current;
			const rightState = await resolveTargetSet(
				incomingDesc,
				params,
				overrides,
			);
			if (!rightState) return current;
			const op = {
				type: effectiveType,
				state: effectiveState,
				rightState,
			};
			const next = await applyOp(current.state, op, params);
			return described(
				{
					...current.description.plan,
					ops: [...current.description.plan.ops, op],
				},
				next,
			);
		}
		if (effectiveType === "join-rows" || effectiveType === "set-math") {
			const incomingDesc =
				effectiveState.incomingSetDescription ??
				effectiveState.target ??
				state.externalSetsByName?.incomingSetDescription;
			if (!incomingDesc) return current;
			const rightState = await resolveTargetSet(
				incomingDesc,
				params,
				overrides,
			);
			if (!rightState) return current;
			const op = {
				type: effectiveType,
				state: effectiveState,
				rightState,
			};
			const next = await applyOp(current.state, op, params);
			return described(
				{
					...current.description.plan,
					ops: [...current.description.plan.ops, op],
				},
				next,
			);
		}
	}

	const ops =
		effectiveType === "filter"
			? [{ type: "filter", state: effectiveState }]
			: effectiveType === "pivot-table" &&
					effectiveState.childSetMode !== "PARENT_DATA"
				? [{ type: "pivot", state: effectiveState }]
				: columnOps(effectiveType, effectiveState);
	if (!ops.length) {
		if (passThrough.has(effectiveType) || isBlank(effectiveState))
			return current;
		throw new Error(`the ${effectiveType} board is not supported`);
	}
	let next = current.state;
	for (const op of ops) next = await applyOp(next, op, params);
	return described(
		{
			...current.description.plan,
			ops: [...current.description.plan.ops, ...ops],
		},
		next,
	);
};

const nodeDescription = async (
	ref: Ref,
	nodeId: string,
	overrides: Record<string, any>,
	params: Params,
): Promise<Described | undefined> => {
	const chain = chainTo(ref, nodeId);
	const [first, ...rest] = chain;
	if (!first) return undefined;
	let current = await rootDescription(
		first.boardState.startingSetDescription,
		params,
		overrides,
	);
	if (!current) return undefined;
	for (const node of rest)
		current = await applyBoard(
			current,
			node.boardType,
			overrides[node.id] ?? node.boardState,
			params,
			overrides,
		);
	return current;
};

const initialBoardState = async (
	ref: Ref,
	parentId: string,
	boardType: string,
	params: Params,
): Promise<Record<string, any>> => {
	if (boardType !== "column-editor") return {};
	const parent = await nodeDescription(ref, parentId, {}, params).catch(
		() => undefined,
	);
	return {
		"@type": "ColumnEditorBoardStateV4",
		existingColumns: parent?.description.columns ?? [],
		newColumns: [],
		selectDistinct: false,
	};
};

const latitudeSetOf = (description: Description) => ({
	identifier: `${description.plan.root.restrictedViewRid ?? description.plan.root.rid}:${description.plan.root.branch}`,
	branch: description.plan.root.branch,
	columns: description.columns,
	warningMetadata: [],
});

const derivedTypes = new Set([
	"aggregate",
	"aggregateFilter",
	"limit",
	"orderBy",
	"sorted",
	"selectColumns",
	"selectDistinct",
	"filter",
	"withAddedColumns",
	"replaceColumns",
	"withReplacedColumns",
	"findAndReplace",
	"splitColumn",
	"combineColumns",
	"duplicated",
	"join",
	"setMath",
	"crossTypeSetMath",
]);

const jobs = new Map<
	string,
	{
		ownerRid: string;
		userId: string;
		latitudeResult: unknown;
		jobId: string;
		isPunted: boolean;
		isQueued: boolean;
		valid: boolean;
		progressPercentage: number;
		cancelled?: boolean;
		refNode?: string;
		resultKey?: string;
	}
>();

const jobOf = (jobId: string) => {
	const job = jobs.get(jobId);
	return job?.userId === currentUser().id ? job : undefined;
};

const submitJob = (ownerRid: string, latitudeResult: unknown) => {
	const jobId = newId();
	jobs.set(jobId, {
		ownerRid,
		userId: currentUser().id,
		latitudeResult,
		jobId,
		isPunted: false,
		isQueued: false,
		valid: true,
		progressPercentage: 100,
	});
	return { type: "jobSucceeded", jobSucceeded: { jobId } };
};

const refIdOf = (v: any): string =>
	typeof v === "string" ? v : (v?.rid ?? v?.id?.rid ?? "");

const handleRoute = async ({ method, segs, url, body }: Route) => {
	const root = segs[0];

	const boardResponseV3 =
		root === "refs" && segs[1] === "v3" && segs[5] === "board-response";
	const boardResponseV2 =
		root === "refs" && segs[2] === "nodes" && segs[4] === "board-response-v2";
	if ((boardResponseV3 || boardResponseV2) && method === "POST") {
		const refId = boardResponseV3 ? segs[2] : segs[1];
		const nodeId = boardResponseV3 ? segs[4] : segs[3];
		const ref = getRef(refId ?? "");
		const node = ref?.nodes.find((n) => n.id === nodeId);
		if (!ref || !node) return notFound("Default:NotFound");
		const params = paramsOf(await body());
		const found = await nodeDescription(ref, node.id, {}, params);
		if (!found) return notFound("Default:NotFound");
		const { description } = found;
		const parent = node.parent
			? await nodeDescription(ref, node.parent, {}, params)
			: undefined;
		return json({
			board: {
				id: { id: node.id },
				nodeId: { id: node.id },
				graphId: { id: ref.id.rid },
				changeId: { id: node.changeId },
				type: node.boardType,
				state: node.boardState,
				viewState: node.boardViewState ?? {},
				childSetDescription: description,
				childSetDescriptionIgnoringDisable: description,
				latitudeSet: latitudeSetOf((parent ?? found).description),
			},
			checkpointInfo: { canCheckpoint: { canCheckpoint: false } },
			exception: null,
		});
	}

	if (root === "refs") {
		if (method === "POST" && segs.length === 1) {
			const b = await body();
			const description = datasetSetDescription(b?.id, b?.branch ?? "master");
			const resolved = await rootDescription(description, {});
			if (!resolved) return notFound("Contour:DatasetViewNotFound");
			const ref = createRef(b?.refName ?? "Path", {
				boardType: "starting",
				boardState: {
					"@type": "StartingBoardStateV4",
					startingSetDescription: description,
				},
				boardViewState: null,
				parameters: {},
				shouldCheckpoint: false,
			});
			return json(refView(ref));
		}
		if (method === "POST" && segs[1] === "batch" && segs[2] === "get") {
			const b = await body();
			const ids: any[] = Array.isArray(b) ? b : (b?.refIds ?? b?.rids ?? []);
			return json(
				ids
					.map((x) => getRef(refIdOf(x)))
					.filter((x): x is Ref => x !== undefined)
					.map(refView),
			);
		}
		const ref = getRef(segs[1] ?? "");
		if (!ref)
			return method === "GET" ? notFound("Default:NotFound") : undefined;
		const rest = segs.slice(/^\d+$/.test(segs[2] ?? "") ? 3 : 2);
		if (method === "GET" && rest.length === 0) return json(refView(ref));
		if (method === "POST" && rest[0] === "create-from-ref-head") {
			const filter = createRef(ref.name, {
				boardType: "starting",
				boardState: {
					"@type": "StartingBoardStateV4",
					startingSetDescription: {
						type: "refIdentified",
						refRid: { rid: ref.id.rid },
						head: { id: ref.head.id },
						graphId: { id: ref.id.rid },
					},
				},
				boardViewState: null,
				parameters: {},
				shouldCheckpoint: false,
			});
			return json(refView(filter));
		}
		if (method === "POST" && rest[0] === "copy") {
			const copy = cloneRef(ref);
			copy.version = { version: 1 };
			return json(refView(copy));
		}
		if (method === "PUT" && rest[0] === "metadata" && rest[1] === "name") {
			ref.name = decodeURIComponent(rest.slice(2).join("/"));
			bump(ref);
			return json(refView(ref));
		}
		if (method === "GET" && rest[0] === "undoredo")
			return json(undoRedoStatus(ref));
		if (method === "GET" && rest[0] === "path") {
			const nodeId = url.searchParams.get("nodeId") ?? ref.head.id;
			return json(chainTo(ref, nodeId).map((n) => ({ id: n.id })));
		}
		if (method === "GET" && rest[0] === "nodes" && rest[2] === "board")
			return json({ snapshots: chainTo(ref, rest[1]).map(snapshot) });
		if (method === "GET" && rest[0] === "nodes" && !rest[1])
			return json(ref.nodes.map(nodeMetadata));
		if (method === "POST" && rest[0] === "nodes" && !rest[1]) {
			const b = await body();
			const parent = url.searchParams.get("parentNodeId") ?? ref.head.id;
			const node = insertNode(
				ref,
				parent,
				b?.boardType,
				b?.boardState ??
					(await initialBoardState(
						ref,
						parent,
						b?.boardType,
						paramsOf(b),
					)),
				b?.parameters,
			);
			node.boardViewState = b?.boardViewState ?? null;
			return json({
				metadata: nodeMetadata(node),
				ref: refView(ref),
				undoRedoStatus: undoRedoStatus(ref),
				updatedDownstreamRefs: [],
			});
		}
		if (method === "POST" && rest[0] === "nodes" && rest[1] === "remove") {
			const b = await body();
			removeNode(ref, b?.id ?? b?.nodeId?.id);
			return json({
				ref: refView(ref),
				undoRedoStatus: undoRedoStatus(ref),
				updatedDownstreamRefs: [],
			});
		}
		if (method === "PUT" && rest[0] === "nodes" && rest[2] === "state") {
			const b = await body();
			const node = ref.nodes.find((n) => n.id === rest[1]);
			if (!node) return notFound("Default:NotFound");
			const fromNodeId = { id: node.id };
			const downstream = ref.nodes.filter((item) =>
				chainTo(ref, item.id).some((ancestor) => ancestor.id === node.id),
			);
			const ids = new Map(downstream.map((item) => [item.id, newId()]));
			for (const item of downstream) {
				item.id = ids.get(item.id)!;
				if (item.parent) item.parent = ids.get(item.parent) ?? item.parent;
			}
			ref.head = { id: ids.get(ref.head.id) ?? ref.head.id };
			node.boardState = b?.state ?? node.boardState;
			node.parameters = b?.parameters ?? node.parameters;
			node.boardViewState = b?.viewState ?? node.boardViewState;
			node.changeId = newId();
			bump(ref);
			return json({
				metadata: {
					fromNodeId,
					toNodeId: { id: node.id },
					requiresRecompute: true,
					pathToRoot: chainTo(ref, ref.head.id).map((item) => ({
						id: item.id,
					})),
					updatedDownstreamRefs: { refToNodeMap: {} },
				},
				ref: refView(ref),
				undoRedoStatus: undoRedoStatus(ref),
				updatedDownstreamRefs: [],
			});
		}
		return undefined;
	}

	if (root === "sets") {
		if (segs[1] !== "v2") return undefined;
		const rest = segs.slice(segs[2] === "v2" ? 3 : 2);
		if (method === "GET" && rest[0] === "datasets") {
			const branch = url.searchParams.get("branch") ?? "master";
			if (!(await datasetFields(rest[1], branch))) return notFound("Contour:DatasetViewNotFound");
			return json(datasetSetDescription(rest[1], branch));
		}
		if (method === "GET" && rest.length === 2 && rest[0] === "tables") {
			const rid = rest[1]?.replace(/^ri\.tables\.main\.table\./, "ri.foundry.main.dataset.");
			const branch = url.searchParams.get("branch") ?? "master";
			if (!rid) return notFound("Contour:DatasetViewNotFound");
			await assertAccess(rid);
			if (!(await datasetFields(rid, branch))) return notFound("Contour:DatasetViewNotFound");
			return json(datasetSetDescription(rid, branch));
		}
		if (method === "GET" && rest.length === 2 && rest[0] === "restrictedViews") {
			const view = restrictedViewInfo(rest[1]);
			if (!view) return notFound("Contour:DatasetViewNotFound");
			await assertAccess(rest[1]);
			await assertAccess(String(view.datasetRid));
			if (!(await datasetFields(String(view.datasetRid), String(view.branchId))))
				return notFound("Contour:DatasetViewNotFound");
			return json(datasetSetDescription(rest[1], String(view.branchId)));
		}
		if (method === "POST" && rest.length === 1 && rest[0] === "child-set-description-for-segment-after-node") {
			const request = await body();
			const ref = getRef(refIdOf(request?.refId ?? request?.refRid));
			if (!ref) return notFound("Default:NotFound");
			const segment = request?.segment?.nodes ?? request?.segment;
			if (!Array.isArray(segment)) return unsupported("segment must contain an array of boards");
			const nodeId = request?.nodeId?.id ?? request?.nodeId;
			const overrides = overridesOf(request);
			const params = paramsOf(request);
			let current = await nodeDescription(ref, nodeId, overrides, params);
			if (!current) return notFound("Default:NotFound");
			for (const board of segment) {
				if (typeof board?.boardType !== "string" || !board?.boardState)
					return unsupported("segment boards require boardType and boardState");
				current = await applyBoard(current, board.boardType, board.boardState, params, overrides);
			}
			return json(current.description);
		}
		if (method === "POST" && rest.length === 1 && rest[0] === "initial-resource-identifiers") {
			const description = await body();
			const found = await rootDescription(description, {}, {});
			if (!found) return notFound("Default:NotFound");
			const source = found.description.plan.root;
			return json([source.restrictedViewRid ?? source.rid]);
		}
		if (rest[0] !== "refs" || method !== "POST") return undefined;
		const ref = getRef(rest[1] ?? "");
		if (!ref) return notFound("Default:NotFound");
		const b = await body();
		const nodeId = rest[3];
		const action = rest[4];
		if (action === "get-resolved-set") {
			const found = await rootDescription(
				b?.setDescription,
				paramsOf(b),
				overridesOf(b),
			);
			return found
				? json(latitudeSetOf(found.description))
				: notFound("Default:NotFound");
		}
		if (action === "resolve-set") {
			const found = await nodeDescription(
				ref,
				nodeId,
				overridesOf(b),
				paramsOf(b),
			);
			return found
				? json(latitudeSetOf(found.description))
				: notFound("Default:NotFound");
		}
		if (action === "child-set-description-for-board-state") {
			const found = await nodeDescription(
				ref,
				nodeId,
				b?.boardState
					? { ...overridesOf(b), [nodeId]: b.boardState }
					: overridesOf(b),
				paramsOf(b),
			);
			return found ? json(found.description) : notFound("Default:NotFound");
		}
		if (action === undefined) {
			const found = await nodeDescription(
				ref,
				nodeId,
				overridesOf(b),
				paramsOf(b),
			);
			return found ? json(found.description) : notFound("Default:NotFound");
		}
		return undefined;
	}

	if (root === "streaming-results" && method === "GET") {
		const result = jobOf(segs[4] ?? "");
		return result?.ownerRid === segs[2] && !result.cancelled
			? new Response(JSON.stringify(result.latitudeResult), {
					headers: { "content-type": "application/octet-stream" },
				})
			: notFound("Default:NotFound");
	}

	if (root === "results") {
		const rest = segs.slice(1);
		while (rest.length && /^v?\d+$/.test(rest[0])) rest.shift();
		if (method === "POST" && rest[0] === "batch" && rest[1] === "cancel-jobs") {
			const b = await body();
			const ids = Array.isArray(b?.jobIds) ? b.jobIds : [];
			for (const id of ids) {
				const job = jobOf(refIdOf(id));
				if (job) { job.cancelled = true; job.valid = false; }
			}
			return json({ cancelledJobIds: ids.filter((id: any) => jobOf(refIdOf(id))) });
		}
		if (method === "POST" && rest[0] === "jobs" && rest[2] === "cancel") {
			const job = jobOf(rest[1]);
			if (!job) return notFound("Default:NotFound");
			job.cancelled = true;
			job.valid = false;
			return json(null);
		}
		if (method === "DELETE" && rest[0] === "refs" && rest[2] === "nodes" && rest[4] === "cancel") {
			const ref = getRef(rest[1]);
			if (!ref?.nodes.some((node) => node.id === rest[3])) return notFound("Default:NotFound");
			for (const job of jobs.values()) if (job.userId === currentUser().id && job.ownerRid === rest[1] && job.refNode === rest[3]) { job.cancelled = true; job.valid = false; }
			return json(null);
		}
		if (method === "POST" && rest[0] === "jobs" && rest[1] === "status") {
			const ids = await body();
			return json(Object.fromEntries((Array.isArray(ids) ? ids : ids?.jobIds ?? []).map((id: any) => [refIdOf(id), jobOf(refIdOf(id))?.cancelled ? { type: "canceled", canceled: { jobId: refIdOf(id) } } : jobOf(refIdOf(id)) ? { type: "succeeded", succeeded: { jobId: refIdOf(id) } } : null])));
		}
		if (method === "GET" && (rest[0] === "owning-rid" || rest[0] === "refs")) {
			const jobId = rest[rest.indexOf("jobs") + 1];
			const result = jobOf(jobId);
			if (!result || result.ownerRid !== rest[1]) return notFound("Default:NotFound");
			const { userId: _, ...view } = result;
			if (rest.at(-1) === "status") return json(result.cancelled ? { type: "canceled", canceled: { jobId } } : { type: "succeeded", succeeded: { jobId } });
			if (rest.at(-1) === "stream") return result.cancelled ? notFound("Default:NotFound") : new Response(JSON.stringify(result.latitudeResult), { headers: { "content-type": "application/octet-stream" } });
			return json(view);
		}
		if (method === "POST" && rest[0] === "owning-rid" && (rest[2] === "compute-custom" || rest[2] === "jobs")) {
			const b = await body();
			const found = await rootDescription(b?.descriptionToCompute ?? b?.setDescription, paramsOf(b), overridesOf(b));
			if (!found) return notFound("Default:NotFound");
			const response = submitJob(rest[1], await runState(found.state, b?.limit ?? 1000));
			return rest[2] === "jobs" ? json({ type: "succeeded", succeeded: response.jobSucceeded }) : json(response);
		}
		if (method !== "POST" || rest[0] !== "refs") return undefined;
		const b = await body();
		const params = paramsOf(b);
		try {
			if (rest[4] === "result") {
				const matching = [...jobs.values()].reverse().find((job) => job.userId === currentUser().id && job.ownerRid === rest[1] && job.refNode === rest[3] && job.resultKey === rest[5] && !job.cancelled);
				return matching ? json(matching.latitudeResult) : notFound("Default:NotFound");
			}
			if (rest[4] === "submit-on-board" || rest[4] === "compute") {
				const ref = getRef(rest[1] ?? "");
				const overrides = overridesOf(b);
				const found =
					ref && (await nodeDescription(ref, rest[3], overrides, params));
				if (!found || !ref) return notFound("Default:NotFound");
				const node = ref.nodes.find((n) => n.id === rest[3]);
				const type = node?.boardType;
				if (type === "pivot-table" && node) {
					const parent =
						node.parent &&
						(await nodeDescription(ref, node.parent, overrides, params));
					if (!parent) return notFound("Default:NotFound");
					const pivot = overrides[node.id] ?? node.boardState;
					const states = await pivotStates(parent.state, pivot);
					const entries = await Promise.all(
						Object.entries(states).map(
							async ([key, state]) =>
								[
									key,
									submitJob(
										rest[1],
										await runState(state, key === "main" ? 1000 : 10_000),
									),
								] as const,
						),
					);
					for (const [key, response] of entries) { const job = jobs.get(response.jobSucceeded.jobId)!; job.refNode = rest[3]; job.resultKey = key; }
					return json(Object.fromEntries(entries));
				}
				const viewer =
					node?.parent &&
					(await nodeDescription(ref, node.parent, overrides, params));
				const viewed =
					viewer &&
					(await viewerResults(
						type,
						viewer.state,
						overrides[node.id] ?? node.boardState,
					));
				if (viewed)
					return json(
						Object.fromEntries(
							Object.entries(viewed).map(([key, result]) => {
								const response = submitJob(rest[1], result);
								const job = jobs.get(response.jobSucceeded.jobId)!;
								job.refNode = rest[3];
								job.resultKey = key;
								return [key, response];
							}),
						),
					);
				const countOnly = type === "starting" || type === "summary";
				const response = submitJob(rest[1], countOnly ? await runCount(found.state) : await runState(found.state, 1000));
				const job = jobs.get(response.jobSucceeded.jobId)!;
				job.refNode = rest[3];
				job.resultKey = "main";
				return json({ main: response });
			}
			if (rest[4] === "compute-custom") {
				const ref = getRef(rest[1]);
				const node = ref?.nodes.find((item) => item.id === rest[3]);
				const parent =
					node?.parent &&
					ref &&
					(await nodeDescription(ref, node.parent, overridesOf(b), params));
				if (!parent) return notFound("Default:NotFound");
				const nodeState = overridesOf(b)[node.id] ?? node?.boardState;
				const extSets = nodeState?.externalSetsByName ?? {};
				const result = await evaluateDescription(
					parent.state,
					b.descriptionToCompute,
					async (description) =>
						(await rootDescription(description, params, overridesOf(b)))
							?.state,
					params,
					extSets,
				);
				if (!result) return unsupported("unsupported description");
				const response = submitJob(rest[1], await runState(result, b.limit ?? 1000));
				const job = jobs.get(response.jobSucceeded.jobId)!;
				job.refNode = rest[3];
				if (typeof b.customResultKey === "string") job.resultKey = b.customResultKey;
				return json(response);
			}
			const requested = b?.setDescription ?? b?.descriptionToCompute;
			if (
				rest[4] === "compute-from-board" &&
				derivedTypes.has(requested?.type)
			) {
				const ref = getRef(rest[1] ?? "");
				const here =
					ref &&
					(await nodeDescription(ref, rest[3] ?? "", overridesOf(b), params));
				if (!here) return notFound("Default:NotFound");
				const node = ref.nodes.find((item) => item.id === rest[3]);
				const nodeState = overridesOf(b)[node?.id ?? ""] ?? node?.boardState;
				const extSets = nodeState?.externalSetsByName ?? {};
				const result = await evaluateDescription(
					here.state,
					requested,
					async (description) =>
						(await rootDescription(description, params, overridesOf(b)))?.state,
					params,
					extSets,
				);
				if (!result) return unsupported("unsupported description");
				const response = submitJob(rest[1], await runState(result, b?.resultQueryLimit ?? 1000));
				jobs.get(response.jobSucceeded.jobId)!.refNode = rest[3];
				return json(response);
			}
			if (
				!requested?.identifier &&
				!requested?.refRid &&
				!["initial", "fossantirPlan"].includes(requested?.type) &&
				!derivedTypes.has(requested?.type)
			)
				return unsupported("unsupported description");
			const found = await rootDescription(requested, params, overridesOf(b));
			if (!found) return notFound("Default:NotFound");
			if (rest[4] === "aggregate") {
				const ref = getRef(rest[1]);
				if (!ref?.nodes.some((node) => node.id === rest[3])) return notFound("Default:NotFound");
				const response = submitJob(rest[1], await runAggregate(found.state, b));
				jobs.get(response.jobSucceeded.jobId)!.refNode = rest[3];
				return json(response);
			}
			if (rest[4] === "compute-from-board") {
				const ref = getRef(rest[1]);
				if (!ref?.nodes.some((node) => node.id === rest[3])) return notFound("Default:NotFound");
				const response = submitJob(rest[1], await runState(found.state, b?.resultQueryLimit ?? 1000));
				jobs.get(response.jobSucceeded.jobId)!.refNode = rest[3];
				return json(response);
			}
			return undefined;
		} catch (error) {
			return unsupported(
				error instanceof Error ? error.message : String(error),
			);
		}
	}

	if (root === "long-poll" && segs[1] === "job" && segs[3] === "status") {
		const jobId = segs[2] ?? "";
		return jobOf(jobId)
			? json({ type: "succeeded", succeeded: { jobId } })
			: json({ type: "notFound", notFound: { jobId } });
	}

	if (root === "column-stats") {
		const isV2 = segs[1] === "v2";
		const rest = isV2 ? segs.slice(2) : segs.slice(1);

		if (method === "POST" && rest[0] === "enumerate" && rest.length === 1) {
			const b = (await body()) ?? {};
			const desc = b.setDescription ?? b.descriptionToCompute ?? b;
			const found = await rootDescription(desc, paramsOf(b), overridesOf(b));
			if (!found) return notFound("Default:NotFound");
			const colName =
				typeof b.column === "string"
					? b.column
					: (b.column?.identifier ?? b.column?.name ?? found.state.fields[0]?.name ?? "");
			const ownerRid =
				found.description.plan.root.rid ||
				(typeof b.owningRid === "string" ? b.owningRid : "contour");
			const enumResult = colName
				? await runColumnEnumeration(found.state, colName, b.limit ?? 1000)
				: tableResult([], [], []);
			return json(submitJob(ownerRid, enumResult));
		}

		if (
			method === "GET" &&
			rest[0] === "analyses" &&
			rest[2] === "parameters" &&
			rest[4] === "enumerate"
		) {
			const analysisId = rest[1] ?? "";
			const emptyTable = tableResult(["value"], [], ["STRING"]);
			return json(submitJob(analysisId, emptyTable));
		}

		if (
			method === "POST" &&
			rest[0] === "refs" &&
			rest[2] === "nodes" &&
			rest[4] === "columns" &&
			rest[6] === "enumerate"
		) {
			const refId = rest[1] ?? "";
			const nodeId = rest[3] ?? "";
			const colName = decodeURIComponent(rest[5] ?? "");
			const ref = getRef(refId);
			const b = (await body()) ?? {};
			const found =
				ref &&
				(await nodeDescription(ref, nodeId, overridesOf(b), paramsOf(b)));
			if (!found || !ref) return notFound("Default:NotFound");
			const enumResult = await runColumnEnumeration(
				found.state,
				colName,
				b.limit ?? 1000,
			);
			return json(submitJob(refId, enumResult));
		}

		if (
			method === "POST" &&
			rest[0] === "refs" &&
			rest[2] === "nodes" &&
			rest[4] === "stats"
		) {
			const refId = rest[1] ?? "";
			const nodeId = rest[3] ?? "";
			const ref = getRef(refId);
			const b = (await body()) ?? {};
			const found =
				ref &&
				(await nodeDescription(ref, nodeId, overridesOf(b), paramsOf(b)));
			if (!found || !ref) return notFound("Default:NotFound");
			const requestedCols = Array.isArray(b.columns)
				? b.columns.map((c: any) =>
						typeof c === "string" ? c : (c?.identifier ?? c?.name ?? ""),
					)
				: undefined;
			const statsResult = await runColumnStats(found.state, requestedCols);
			return json(submitJob(refId, statsResult));
		}

		if (method === "POST" && rest[0] === "owning-rid" && rest[2] === "stats") {
			const owningRid = rest[1] ?? "";
			const b = (await body()) ?? {};
			const desc = b.setDescription ?? b.descriptionToCompute ?? b;
			const found = await rootDescription(desc, paramsOf(b), overridesOf(b));
			if (!found) return notFound("Default:NotFound");
			const requestedCols = Array.isArray(b.columns)
				? b.columns.map((c: any) =>
						typeof c === "string" ? c : (c?.identifier ?? c?.name ?? ""),
					)
				: undefined;
			const statsResult = await runColumnStats(found.state, requestedCols);
			return json(submitJob(owningRid, statsResult));
		}

		if (
			method === "POST" &&
			(rest[1] === "get-column-suggested-values" ||
				rest[1] === "get-filtered-column-suggested-values")
		) {
			const analysisId = rest[0] ?? "";
			const b = (await body()) ?? {};
			const ds = b.datasourceIdentifier;
			const rid =
				ds?.dataset?.rid ??
				ds?.table?.rid ??
				ds?.restrictedView?.rid ??
				(typeof b.resource === "string"
					? b.resource
					: (b.resource?.rid ?? ""));
			const branch =
				ds?.dataset?.branch ??
				ds?.table?.branch ??
				(typeof b.branch === "string" ? b.branch : "master");
			const colName =
				typeof b.column === "string"
					? b.column
					: Array.isArray(b.columns) && typeof b.columns[0] === "string"
						? b.columns[0]
						: (b.column?.identifier ?? b.column?.name ?? "");
			const desc = datasetSetDescription(rid, branch);
			const found = rid ? await rootDescription(desc, {}) : undefined;
			if (!found || !colName) {
				const job = submitJob(
					analysisId,
					tableResult([colName || "value"], [], ["STRING"]),
				);
				return json({
					jobInfo: {
						type: "succeeded",
						succeeded: { jobId: job.jobSucceeded.jobId },
					},
				});
			}
			let targetState = found.state;
			const columnsToFilter = b.columnsToFilter;
			if (
				columnsToFilter &&
				typeof columnsToFilter === "object" &&
				!Array.isArray(columnsToFilter)
			) {
				for (const [filterCol, filterVals] of Object.entries(columnsToFilter)) {
					const vals = Array.isArray(filterVals)
						? filterVals
						: filterVals !== undefined && filterVals !== null
							? [filterVals]
							: [];
					if (vals.length === 0) continue;
					targetState = await applyOp(
						targetState,
						{
							type: "filter",
							state: {
								filterGroup: {
									type: "filter-group",
									operation: "ALL",
									filterTypes: [
										{
											type: "alpha-filter",
											columns: [{ identifier: filterCol, name: filterCol }],
											terms: vals.map((v) => String(v)),
											isCaseSensitive: true,
										},
									],
								},
							},
						},
						{},
					);
				}
			}
			const enumResult = await runColumnEnumeration(
				targetState,
				colName,
				b.limit ?? 1000,
			);
			const singleColTable = tableResult(
				[colName],
				(enumResult.results[0] ?? []).map((v: unknown) => [v]),
				[enumResult.columnTypes[0]?.type ?? "STRING"],
			);
			const job = submitJob(analysisId, singleColTable);
			return json({
				jobInfo: {
					type: "succeeded",
					succeeded: { jobId: job.jobSucceeded.jobId },
				},
			});
		}

		return undefined;
	}

	if (root === "datasets") {
		if (method === "POST" && segs[1] === "batch" && segs.length === 2)
			return json([]);
		if (method === "POST" && segs[1] === "refs" && segs.length === 3) {
			const ref = getRef(segs[2] ?? "");
			if (!ref) return notFound("Default:NotFound");
			const nodeId = url.searchParams.get("nodeId") ?? ref.head.id;
			if (!ref.nodes.some((node) => node.id === nodeId))
				return notFound("Default:NotFound");
			const first = chainTo(ref, nodeId)[0];
			return json([first?.boardState.startingSetDescription].filter(Boolean));
		}
		return undefined;
	}

	return undefined;
};

export const evaluateNodeData = async (
	ref: Ref,
	nodeId: string,
	overrides: Record<string, any> = {},
	rawParams: any = {},
	rowLimit: number | null = 10_000,
) => {
	const params = paramsOf(rawParams);
	const node =
		ref.nodes.find((n) => n.id === nodeId) ??
		ref.nodes.find((n) => n.id === ref.head.id);
	if (!node) return undefined;
	const found = await nodeDescription(ref, node.id, overrides, params);
	if (!found) return undefined;
	let state = found.state;
	if (node.boardType === "pivot-table" && node.parent) {
		const pivot = overrides[node.id] ?? node.boardState;
		const parent = await nodeDescription(ref, node.parent, overrides, params);
		if (parent) {
			if (pivot?.childSetMode === "PARENT_DATA") state = parent.state;
			else state = (await pivotStates(parent.state, pivot)).main;
		}
	}
	const table = await runState(state, rowLimit);
	const rowCount = table.resultSize;
	const rows = Array.from({ length: rowCount }, (_, r) =>
		table.columns.map((_, c) => table.results[c]?.[r] ?? null),
	);
	const fields = table.columns.map((name, i) => ({
		name,
		type: table.columnTypes[i]?.type ?? "STRING",
		nullable: true,
	}));
	return { fields, columns: table.columns, rows, table };
};

export const handlePaths = async (route: Route) => {
	try {
		return await handleRoute(route);
	} catch (error) {
		return unsupported(error instanceof Error ? error.message : String(error));
	}
};
