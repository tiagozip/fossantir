import { kvGet, kvWriter } from "../db";
import { currentUser } from "./current-user";
import "./store";

export type ApplicationType = "AI_FDE" | "AIP_ASSIST";

export type ContextItem = {
	id: string;
	type: string;
	version: number;
	content: unknown;
	fallbackMessages: unknown[];
	childOrder: string[];
};

export type Thread = {
	id: string;
	ownerId: string;
	name: string;
	applicationType: ApplicationType;
	agentState: Record<string, unknown>;
	order: string[];
	items: ContextItem[];
	markings?: string[];
	version: number;
	createdAt: string;
	updatedAt: string;
};

export type Json = Record<string, unknown>;

export type UserSettings = {
	attributionSettings: Json;
	skillEnablementSettings: { skillConfigs: Record<string, unknown> };
	modelSelectionSettings: Json;
	bulkToolApprovalSettings: Json;
};

export type EnrollmentSettings = {
	promotedSkills: Record<string, unknown>;
	modelSettings: Json;
};

type State = {
	threads: Record<string, Thread>;
	settings: Record<string, UserSettings>;
	enrollments: Record<string, EnrollmentSettings>;
};

const persisted = (await kvGet<State>("ai-fde", "state")) ?? {
	threads: {},
	settings: {},
	enrollments: {},
};

persisted.threads ??= {};
persisted.settings ??= {};
persisted.enrollments ??= {};

const threads = new Map(Object.entries(persisted.threads));
const settings = new Map(Object.entries(persisted.settings));
const enrollments = new Map(Object.entries(persisted.enrollments));

export const save = kvWriter("ai-fde", "state", () => ({
	...persisted,
	threads: Object.fromEntries(threads),
	settings: Object.fromEntries(settings),
	enrollments: Object.fromEntries(enrollments),
}));

export const isRecord = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

export const defaultUserSettings = (): UserSettings => ({
	attributionSettings: {},
	skillEnablementSettings: { skillConfigs: {} },
	modelSelectionSettings: {
		fast: { type: "default", default: {} },
		balanced: { type: "default", default: {} },
		smart: { type: "default", default: {} },
		initialMainAgentModelCategory: {
			type: "platformDefault",
			platformDefault: {},
		},
	},
	bulkToolApprovalSettings: {},
});

export const userSettings = () => {
	const { id } = currentUser();
	const value = { ...defaultUserSettings(), ...settings.get(id) };
	settings.set(id, value);
	return value;
};

export const enrollmentSettings = (rid: string) => {
	const value = enrollments.get(rid) ?? { promotedSkills: {}, modelSettings: {} };
	enrollments.set(rid, value);
	return value;
};

export const ownThreads = () => {
	const { id } = currentUser();
	return Array.from(threads.values()).filter(
		(thread) => thread.ownerId === id,
	);
};

export const ownThread = (id: string) => {
	const thread = threads.get(id);
	return thread?.ownerId === currentUser().id ? thread : undefined;
};

export const createThread = (input: {
	name: string;
	applicationType?: string;
	agentState?: unknown;
}) => {
	const now = new Date().toISOString();
	const thread: Thread = {
		id: crypto.randomUUID(),
		ownerId: currentUser().id,
		name: input.name,
		applicationType:
			input.applicationType === "AIP_ASSIST" ? "AIP_ASSIST" : "AI_FDE",
		agentState: isRecord(input.agentState) ? input.agentState : {},
		order: [],
		items: [],
		version: 1,
		createdAt: now,
		updatedAt: now,
	};
	threads.set(thread.id, thread);
	save();
	return thread;
};

export const deleteThread = (id: string) => {
	threads.delete(id);
	save();
};

export const touch = (thread: Thread) => {
	thread.version += 1;
	thread.updatedAt = new Date().toISOString();
	save();
};

export const reachableItems = (thread: Thread, rootIds: string[]) => {
	const byId = new Map(thread.items.map((item) => [item.id, item]));
	const seen = new Set<string>();
	const visit = (id: string) => {
		const item = byId.get(id);
		if (!item || seen.has(id)) return;
		seen.add(id);
		for (const child of item.childOrder) visit(child);
	};
	for (const id of rootIds) visit(id);
	return seen;
};
