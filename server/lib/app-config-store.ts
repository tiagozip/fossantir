import { kvGet, kvSet, pg, transaction } from "../db";

export type Scope = "ENROLLMENT" | "ORGANIZATION" | "NAMESPACE";

export type Revision = {
	version: number;
	author: string;
	timestamp: string;
	message: string | null;
	content: unknown;
};

type Persisted = Record<string, Revision[]>;

export const configs: Record<string, { scope: Scope; documents: string[] }> = {
	stencil: { scope: "NAMESPACE", documents: [] },
	"appconfig-mt-pace-config": {
		scope: "ENROLLMENT",
		documents: ["ri.appconfig..mt-pace.config"],
	},
	"appconfig-mt-pgl-config": {
		scope: "ENROLLMENT",
		documents: ["ri.appconfig..mt-pgl.config"],
	},
	"browser-app-config": {
		scope: "NAMESPACE",
		documents: ["ri.browser..app.config"],
	},
	"appconfig-browser-config": {
		scope: "ORGANIZATION",
		documents: ["ri.appconfig..browser.config"],
	},
	"gotham-tagging-config": {
		scope: "ORGANIZATION",
		documents: ["ri.gotham..tagging.config"],
	},
	"gotham-appbar-config": {
		scope: "ORGANIZATION",
		documents: ["ri.gotham..appbar.config"],
	},
	"appconfig-scoped-titanium-config": {
		scope: "ORGANIZATION",
		documents: ["ri.appconfig..scoped-titanium.config"],
	},
	"appconfig-maverick-mt-config": { scope: "ORGANIZATION", documents: [] },
	"appconfig-externalsystemconnector-controlpanel-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..externalsystemconnector-controlpanel.config"],
	},
	"appconfig-artifacts-fe-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..artifacts.fe-config"],
	},
	"appconfig-tiles2-mt-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..tiles2.mt.config"],
	},
	"appconfig-chat-bridge-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..chat-bridge.config"],
	},
	"appconfig-cerberus-mt-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..cerberus-mt.config"],
	},
	"appconfig-cosmos-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..cosmos.config"],
	},
	"appconfig-gaia-mt-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..gaia.mt.config"],
	},
	"appconfig-gaia-mt-enhancements-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..gaia.mt.enhancements-config"],
	},
	"appconfig-gaia-mt-ns-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..gaia.mt-ns.config"],
	},
	"appconfig-gaia-mt-searchtemplateconfig": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..gaia.mt.searchtemplateconfig"],
	},
	"appconfig-threedlandingapp-config": {
		scope: "ORGANIZATION",
		documents: ["ri.appconfig..threedlandingapp.config"],
	},
	"appconfig-polis-config": {
		scope: "ORGANIZATION",
		documents: ["ri.appconfig..polis.config"],
	},
	"video-app-config": {
		scope: "NAMESPACE",
		documents: ["ri.video..app.config"],
	},
	"appconfig-chat-config": {
		scope: "NAMESPACE",
		documents: ["ri.appconfig..chat.config"],
	},
};

const readStoredDocuments = () => kvGet<Persisted>("app-config", "documents");

export const readDocuments = async () => (await readStoredDocuments()) ?? {};
let persisted = new Map(Object.entries(await readDocuments()));
let pendingSave: Promise<unknown> = Promise.resolve();
export const flushAppConfigs = () => pendingSave;
export const flushDocuments = flushAppConfigs;

export const refreshAppConfigs = async () => {
	for (;;) {
		const pending = pendingSave;
		await pending;
		const stored = await readStoredDocuments();
		if (pending !== pendingSave) continue;
		if (stored) persisted = new Map(Object.entries(stored));
		return;
	}
};

const keyOf = (config: string, scopeKey: string, documentId: string) =>
	`${config}|${scopeKey}|${documentId}`;

export const scopeKeyOf = (scope: unknown) => {
	const value = scope as Record<string, unknown> | undefined;
	const type = value?.type;
	if (typeof type !== "string") return undefined;
	const id = value?.[type];
	return typeof id === "string" ? `${type}:${id}` : type;
};

type DocumentArgs =
	| [config: string, scopeKey: string, documentId: string]
	| [documents: Persisted, config: string, scopeKey: string, documentId: string]
	| [config: string, scopeKey: string, documentId: string, documents: Persisted | undefined];

const hasLeadingSnapshot = <Args extends unknown[]>(args: Args): args is Extract<Args, [Persisted, ...unknown[]]> =>
	typeof args[0] !== "string";

export const history = (...args: DocumentArgs): Revision[] => {
	const [config, scopeKey, documentId, documents] = hasLeadingSnapshot(args)
		? [args[1], args[2], args[3], args[0]] as const
		: args;
	const key = keyOf(config, scopeKey, documentId);
	return ((documents ? documents[key] : persisted.get(key)) ?? []).slice();
};

export const scopesForDocument = (config: string, documentId: string, documents?: Persisted) => {
	const prefix = `${config}|`;
	const suffix = `|${documentId}`;
	const keys = documents ? Object.keys(documents) : [...persisted.keys()];
	return keys.filter((key) => key.startsWith(prefix) && key.endsWith(suffix))
		.map((key) => key.slice(prefix.length, -suffix.length));
};

export const latest = (...args: DocumentArgs) => history(...args)[0];

export const currentDocuments = (config: string) =>
	[...persisted]
		.filter(([key]) => key.startsWith(`${config}|`))
		.map(([key, revisions]) => ({ key, revision: revisions[0] }));

export const scopedHistory = (config: string, documentId: string) =>
	scopesForDocument(config, documentId)
		.flatMap((scopeKey) => history(config, scopeKey, documentId).map((revision) => ({ scopeKey, revision })))
		.sort((a, b) => b.revision.timestamp.localeCompare(a.revision.timestamp));

export const documentIds = (...args:
	| [config: string, scopeKey: string]
	| [documents: Persisted, config: string, scopeKey: string]
	| [config: string, scopeKey: string, documents: Persisted | undefined]
) => {
	const [config, scopeKey, documents] = hasLeadingSnapshot(args)
		? [args[1], args[2], args[0]] as const
		: args;
	const prefix = `${config}|${scopeKey}|`;
	const keys = documents ? Object.keys(documents) : [...persisted.keys()];
	const stored = keys
		.filter((key) => key.startsWith(prefix))
		.map((key) => key.slice(prefix.length));
	return [...new Set([...(configs[config]?.documents ?? []), ...stored])];
};

type RevisionDraft = Omit<Revision, "version">;

const withStoredDocuments = <T>(update: (documents: Persisted) => Promise<T>) =>
	transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext('app-config/documents')::bigint)`;
		return update(await readDocuments());
	});

const removeDocuments = (matches: (key: string) => boolean) => {
	for (const key of persisted.keys()) {
		if (matches(key)) persisted.delete(key);
	}
	const save = pendingSave.catch(() => undefined).then(() =>
		withStoredDocuments(async (documents) => {
			let removedVersions = 0;
			for (const key of Object.keys(documents)) {
				if (!matches(key)) continue;
				removedVersions += documents[key].length;
				delete documents[key];
			}
			await kvSet("app-config", "documents", documents);
			return removedVersions;
		}),
	);
	pendingSave = save;
	return save;
};

export const reset = (config: string, scopeKey: string, documentId: string) => {
	const key = keyOf(config, scopeKey, documentId);
	return removeDocuments((storedKey) => storedKey === key);
};

export const clearDocument = async (config: string, scopeKey: string, documentId: string) => {
	await reset(config, scopeKey, documentId);
};

export const clear = async (config: string, scopeKey: string, documentId?: string) => {
	if (documentId) {
		await reset(config, scopeKey, documentId);
		return;
	}
	const prefix = `${config}|${scopeKey}|`;
	await removeDocuments((key) => key.startsWith(prefix));
};

const persistRevision = (key: string, revision: RevisionDraft, expected?: unknown) =>
	withStoredDocuments(async (documents) => {
		const entries = documents[key] ?? [];
		if (expected != null && String(expected) !== String(entries[0]?.version)) return undefined;
		const created = { ...revision, version: (entries[0]?.version ?? 0) + 1 };
		documents[key] = [created, ...entries];
		await kvSet("app-config", "documents", documents);
		return created;
	});

export function append(config: string, scopeKey: string, documentId: string, revision: RevisionDraft): Revision;
export function append(config: string, scopeKey: string, documentId: string, revision: RevisionDraft, expected: unknown): Promise<Revision | undefined>;
export function append(
	config: string,
	scopeKey: string,
	documentId: string,
	revision: RevisionDraft,
	...versionCheck: [] | [expected: unknown]
) {
	const key = keyOf(config, scopeKey, documentId);
	if (versionCheck.length) {
		const save = pendingSave.catch(() => undefined).then(() => persistRevision(key, revision, versionCheck[0]));
		pendingSave = save;
		return save.then(async (saved) => {
			await refreshAppConfigs();
			return saved;
		});
	}
	const entries = persisted.get(key) ?? [];
	const created = { ...revision, version: (entries[0]?.version ?? 0) + 1 };
	persisted.set(key, [created, ...entries]);
	pendingSave = pendingSave.catch(() => undefined).then(async () => {
		const saved = await persistRevision(key, revision);
		if (saved) created.version = saved.version;
	});
	return created;
}
