import { kvGet, kvWriter } from "../db";
import "./store";

export type LlmUsageEvent = {
	languageModelRid?: string;
	enrollmentRid?: string;
	projectRid?: string;
	resourceRid?: string;
	id: string;
	userId: string;
	providerId: string;
	modelApiName: string;
	modelId: string;
	inputTokens: number;
	outputTokens: number;
	status: "ok" | "error";
	error?: string;
	timestamp: string;
};

export type LlmUsageAggregate = {
	requests: number;
	errors: number;
	inputTokens: number;
	outputTokens: number;
	lastUsedAt: string | null;
};

type PersistedUsage = {
	byUser: Record<string, LlmUsageAggregate>;
	byModel: Record<string, LlmUsageAggregate>;
	byProvider: Record<string, LlmUsageAggregate>;
	recent: LlmUsageEvent[];
};

const maxRecentEvents = 500;

const emptyAggregate = (): LlmUsageAggregate => ({
	requests: 0,
	errors: 0,
	inputTokens: 0,
	outputTokens: 0,
	lastUsedAt: null,
});

const persisted: PersistedUsage = (await kvGet<PersistedUsage>(
	"llm-usage",
	"state",
)) ?? {
	byUser: {},
	byModel: {},
	byProvider: {},
	recent: [],
};

persisted.byUser ??= {};
persisted.byModel ??= {};
persisted.byProvider ??= {};
persisted.recent ??= [];

const save = kvWriter("llm-usage", "state", () => persisted);

const bump = (
	bucket: Record<string, LlmUsageAggregate>,
	key: string,
	event: LlmUsageEvent,
) => {
	const current = bucket[key] ?? emptyAggregate();
	current.requests += 1;
	if (event.status === "error") current.errors += 1;
	current.inputTokens += Math.max(0, Math.floor(event.inputTokens || 0));
	current.outputTokens += Math.max(0, Math.floor(event.outputTokens || 0));
	current.lastUsedAt = event.timestamp;
	bucket[key] = current;
};

export const recordLlmUsage = async (input: {
	languageModelRid?: string;
	enrollmentRid?: string;
	projectRid?: string;
	resourceRid?: string;
	userId: string;
	providerId: string;
	modelApiName: string;
	modelId: string;
	inputTokens: number;
	outputTokens: number;
	status: "ok" | "error";
	error?: string;
}) => {
	const event: LlmUsageEvent = {
		id: crypto.randomUUID(),
		userId: input.userId,
		providerId: input.providerId,
		modelApiName: input.modelApiName,
		modelId: input.modelId,
		...(input.languageModelRid ? { languageModelRid: input.languageModelRid } : {}),
		...(input.enrollmentRid ? { enrollmentRid: input.enrollmentRid } : {}),
		...(input.projectRid ? { projectRid: input.projectRid } : {}),
		...(input.resourceRid ? { resourceRid: input.resourceRid } : {}),
		inputTokens: Math.max(0, Math.floor(input.inputTokens || 0)),
		outputTokens: Math.max(0, Math.floor(input.outputTokens || 0)),
		status: input.status,
		...(input.error ? { error: input.error } : {}),
		timestamp: new Date().toISOString(),
	};
	bump(persisted.byUser, event.userId, event);
	bump(persisted.byModel, event.modelApiName, event);
	bump(persisted.byProvider, event.providerId, event);
	persisted.recent.unshift(event);
	if (persisted.recent.length > maxRecentEvents)
		persisted.recent.length = maxRecentEvents;
	await save();
	return event;
};

export const getLlmUsageSummary = () => ({
	totals: Object.values(persisted.byProvider).reduce(
		(acc, cur) => ({
			requests: acc.requests + cur.requests,
			errors: acc.errors + cur.errors,
			inputTokens: acc.inputTokens + cur.inputTokens,
			outputTokens: acc.outputTokens + cur.outputTokens,
		}),
		{ requests: 0, errors: 0, inputTokens: 0, outputTokens: 0 },
	),
	byUser: { ...persisted.byUser },
	byModel: { ...persisted.byModel },
	byProvider: { ...persisted.byProvider },
	recent: [...persisted.recent],
});

export const resetLlmUsage = async () => {
	persisted.byUser = {};
	persisted.byModel = {};
	persisted.byProvider = {};
	persisted.recent = [];
	await save();
};
