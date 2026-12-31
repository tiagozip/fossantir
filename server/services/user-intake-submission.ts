import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import {
	invalidArgument,
	permissionDenied,
	resourceNotFound,
} from "../lib/conjure";
import { isAdminCaller, organizationsOf } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/multipass/api/user-intake/v2";
const submissions = "user-intake-submissions-v2";
const files = "user-intake-files-v2";
const controls = "user-intake-access-v2";
const challenges = "user-intake-challenges-v2";
type Challenge = { userId: string; expiresAt: number };
const challengeKey = (token: string) =>
	new Bun.CryptoHasher("sha256").update(token).digest("hex");
export const issueIntakeChallenge = async (userId: string) => {
	await migrate();
	const token = crypto.randomUUID();
	await kvSet(challenges, challengeKey(token), {
		userId,
		expiresAt: Date.now() + 30 * 60_000,
	});
	return token;
};
type Form = {
	form: { id: string; name: string; sections: unknown[] };
	formSettings: Record<string, unknown>;
};
type Configuration = { version: number; form: Form; supplementalForms: Form[] };
type Published = Configuration & {
	minimumRequiredConfigurationVersion: number;
};
type InputResponse = { type: string; [key: string]: unknown };
const record = (value: unknown): value is Record<string, unknown> =>
	Boolean(value && typeof value === "object" && !Array.isArray(value));
const fileData = (response: InputResponse) =>
	response.type === "file" && record(response.file) ? response.file : undefined;
const inputIds = (sections: unknown[]) => {
	const ids = new Set<string>();
	const visit = (value: unknown) => {
		if (Array.isArray(value)) {
			for (const child of value) visit(child);
			return;
		}
		if (!record(value)) return;
		for (const [key, child] of Object.entries(value)) {
			if ((key === "inputs" || key === "nestedInputs") && record(child))
				for (const id of Object.keys(child)) ids.add(id);
			if ((key === "id" || key === "inputId") && typeof child === "string")
				ids.add(child);
			visit(child);
		}
	};
	visit(sections);
	return ids;
};
type Submission = {
	rid: string;
	userId: string;
	formId: string;
	configurationVersion: number;
	responses: InputResponse[];
	invokedAt: string;
	revoked: boolean;
	securityRid: string;
	history: { type: string; timestamp: string; actor: string }[];
};
type File = { userId: string; content: string };
const missing = () => resourceNotFound("UserIntake:NotFound");
const administers = (userId: string) => {
	if (isAdminCaller()) return true;
	const mine = organizationsOf(currentUser().id);
	return currentUser().isAdmin && organizationsOf(userId).some((rid) => mine.includes(rid));
};
const canManage = (actor: string, userId: string) =>
	(!actor.startsWith("challenge:") && administers(userId)) ||
	userId === actor;
const published = async (userId: string): Promise<Published | undefined> => {
	const rows =
		await pg`select k.value from kv k where k.namespace = 'user-intake-configuration-v2'
		and (k.key = 'ri.multipass..authentication-provider.password' or k.key in
		(select 'ri.multipass..authentication-provider.' || provider_id from oidc_identities where user_id::text = ${userId})) order by (k.key = 'ri.multipass..authentication-provider.password'), k.key`;
	for (const row of rows) {
		const state = row.value as {
			versions: Configuration[];
			settings?: {
				publishedConfigurationVersion?: number;
				minimumRequiredConfigurationVersion?: number;
			};
		};
		const version = state.versions.find(
			(v) => v.version === state.settings?.publishedConfigurationVersion,
		);
		if (version)
			return {
				...version,
				minimumRequiredConfigurationVersion:
					state.settings?.minimumRequiredConfigurationVersion ??
					version.version,
			};
	}
};
const forUser = async (userId: string) =>
	(
		await pg`select value from kv where namespace = ${submissions} and value->>'userId' = ${userId} order by value->>'invokedAt' desc, key`
	).map((row) => row.value as Submission);
const states = async (userId: string, scope = userId) => {
	const configuration = await published(userId);
	if (!configuration) return null;
	const entries = await forUser(scope);
	const restrictions = (await kvGet<string[]>(controls, userId)) ?? [];
	const state = (form: Form) => {
		const latest = entries.find((s) => s.formId === form.form.id);
		const prevented = restrictions.includes(form.form.id);
		const requiredVersion = prevented
			? configuration.version
			: configuration.minimumRequiredConfigurationVersion;
		return {
			...form,
			latestApprovedSubmission: latest ?? null,
			openSubmission: null,
			isRevoked: latest?.revoked ?? false,
			restrictedAccessPeriodPrevented: prevented,
			isUserAccessAllowed: Boolean(
				latest &&
					!latest.revoked &&
					latest.configurationVersion >= requiredVersion,
			),
		};
	};
	return {
		configurationVersion: configuration.version,
		minimumRequiredConfigurationVersion:
			configuration.minimumRequiredConfigurationVersion,
		form: state(configuration.form),
		supplementalForms: configuration.supplementalForms.map(state),
	};
};
const validIds = (value: unknown): value is string[] =>
	Array.isArray(value) &&
	value.length <= 100 &&
	value.every((id) => typeof id === "string");
const submit = async (
	actor: string,
	userId: string,
	raw: unknown,
	previous?: Submission,
	scope = userId,
) => {
	if (
		!record(raw) ||
		typeof raw.formId !== "string" ||
		typeof raw.configurationVersion !== "number" ||
		!Number.isInteger(raw.configurationVersion) ||
		!Array.isArray(raw.responses) ||
		raw.responses.length > 1000
	)
		return invalidArgument();
	const configuration = await published(userId);
	const form =
		configuration &&
		[configuration.form, ...configuration.supplementalForms].find(
			(f) => f.form.id === raw.formId,
		);
	if (!form || raw.configurationVersion !== configuration?.version)
		return invalidArgument("Default:InvalidArgument", {
			field: "configurationVersion",
		});
	if (
		previous &&
		(previous.formId !== raw.formId ||
			previous.configurationVersion !== raw.configurationVersion)
	)
		return invalidArgument();
	const seen = new Set<string>();
	const allowed = inputIds(form.form.sections);
	const responses: InputResponse[] = [];
	for (const response of raw.responses as unknown[]) {
		if (!record(response) || typeof response.type !== "string")
			return invalidArgument();
		const data = response[response.type];
		if (
			!record(data) ||
			typeof data.inputId !== "string" ||
			!allowed.has(data.inputId) ||
			seen.has(data.inputId) ||
			![
				"text",
				"select",
				"multiSelect",
				"multiText",
				"date",
				"acknowledgement",
				"file",
			].includes(response.type)
		)
			return invalidArgument();
		seen.add(data.inputId);
		if (response.type === "text" && typeof data.text !== "string")
			return invalidArgument();
		if (
			response.type === "select" &&
			(!Number.isInteger(data.index) || Number(data.index) < 0)
		)
			return invalidArgument();
		if (
			response.type === "multiText" &&
			(!Array.isArray(data.values) ||
				!data.values.every((v: unknown) => typeof v === "string"))
		)
			return invalidArgument();
		if (
			response.type === "multiSelect" &&
			(!Array.isArray(data.indices) ||
				!data.indices.every(
					(v: unknown) => Number.isInteger(v) && Number(v) >= 0,
				))
		)
			return invalidArgument();
		if (
			response.type === "date" &&
			(typeof data.timestamp !== "string" ||
				!Number.isFinite(Number(data.timestamp)))
		)
			return invalidArgument();
		if (response.type === "file") {
			if (typeof data.fileId !== "string") return invalidArgument();
			const file = await kvGet<File>(files, data.fileId);
			const retained = previous?.responses
				.map(fileData)
				.some((f) => f?.fileId === data.fileId && f?.inputId === data.inputId);
			if (!file || (file.userId !== actor && !retained))
				return invalidArgument("Default:InvalidArgument", { field: "fileId" });
		}
		responses.push({ type: response.type, [response.type]: data });
	}
	const timestamp = new Date().toISOString();
	const rid =
		previous?.rid ??
		`ri.multipass.main.user-intake-submission.${crypto.randomUUID()}`;
	const entry: Submission = {
		rid,
		userId: scope,
		formId: raw.formId,
		configurationVersion: raw.configurationVersion,
		responses,
		invokedAt: previous?.invokedAt ?? timestamp,
		revoked: previous?.revoked ?? false,
		securityRid: previous?.securityRid ?? rid,
		history: [
			...(previous?.history ?? []),
			{ type: previous ? "updated" : "submitted", timestamp, actor },
		],
	};
	await kvSet(submissions, rid, entry);
	return json(rid);
};
const svc: Service = {
	name: "user-intake-submission",
	prefix,
	handle: async ({ method, path, body, req, url }) => {
		const all = path
			.slice(prefix.length)
			.split("/")
			.filter(Boolean)
			.map(decodeURIComponent);
		const challenge = all[0] === "challenge";
		const parts = challenge ? all.slice(2) : all;
		const route = parts.join("/");
		const download =
			method === "GET" &&
			parts.length === 5 &&
			parts[0] === "submissions" &&
			parts[2] === "input" &&
			parts[4] === "file";
		const activity =
			method === "GET" &&
			parts.length === 3 &&
			parts[0] === "submissions" &&
			parts[2] === "activity";
		if (
			challenge &&
			!download &&
			!activity &&
			!(method === "GET" && route === "forms") &&
			!(
				method === "POST" &&
				["file", "submissions", "submissions/latest"].includes(route)
			)
		)
			return undefined;
		if (challenge && !all[1]) return missing();
		const key = challenge ? challengeKey(all[1]) : undefined;
		const grant = key ? await kvGet<Challenge>(challenges, key) : undefined;
		if (
			challenge &&
			(!grant ||
				grant.expiresAt <= Date.now() ||
				grant.userId !== currentUser().id)
		)
			return missing();
		const actor = key ? `challenge:${key}` : currentUser().id;
		if (challenge && activity) {
			const entry = await kvGet<Submission>(submissions, parts[1]);
			if (!entry || entry.userId !== actor) return missing();
			const start = Number(url.searchParams.get("pageToken") ?? 0);
			if (!Number.isInteger(start) || start < 0) return invalidArgument();
			const page = entry.history.slice(start, start + 50);
			return json({
				values: page,
				nextPageToken:
					start + 50 < entry.history.length ? String(start + 50) : null,
			});
		}
		if (method === "POST" && route === "submission/regex") {
			const raw = await body();
			if (
				!Array.isArray(raw) ||
				raw.length > 100 ||
				raw.some(
					(v) =>
						typeof v?.regex !== "string" ||
						typeof v?.value !== "string" ||
						v.regex.length > 1000 ||
						v.value.length > 10000,
				)
			)
				return invalidArgument();
			const child = Bun.spawn(
				[
					process.execPath,
					"-e",
					"const r=JSON.parse(await Bun.stdin.text());console.log(JSON.stringify(r.map(v=>new RegExp('^(?:'+v.regex+')$').test(v.value))))",
				],
				{ stdin: "pipe", stdout: "pipe", stderr: "pipe" },
			);
			child.stdin.write(JSON.stringify(raw));
			child.stdin.end();
			const timer = setTimeout(() => child.kill(), 1000);
			try {
				const output = await new Response(child.stdout).text();
				if ((await child.exited) !== 0) return invalidArgument();
				return json(JSON.parse(output));
			} finally {
				clearTimeout(timer);
			}
		}
		await migrate();
		if (method === "POST" && route === "file") {
			const reader = req.body?.getReader();
			if (!reader) return invalidArgument();
			const chunks: Uint8Array[] = [];
			let size = 0;
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				size += value.byteLength;
				if (size > 5 * 1024 * 1024) {
					await reader.cancel();
					return invalidArgument();
				}
				chunks.push(value);
			}
			const fileId = crypto.randomUUID();
			await kvSet(files, fileId, {
				userId: actor,
				content: Buffer.concat(chunks, size).toString("base64"),
			});
			return json({ fileId });
		}
		if (
			method === "GET" &&
			(route === "forms" ||
				(parts.length === 3 && parts[0] === "forms" && parts[1] === "user"))
		) {
			const userId = challenge ? actor : (parts[2] ?? actor);
			if (!canManage(actor, userId)) return permissionDenied();
			return json(
				await states(grant?.userId ?? userId, challenge ? actor : userId),
			);
		}
		if (method === "POST" && route === "forms/batch") {
			const ids = await body();
			if (!validIds(ids)) return invalidArgument();
			if (!ids.every((id) => canManage(actor, id))) return permissionDenied();
			return json(
				Object.fromEntries(
					await Promise.all(ids.map(async (id) => [id, await states(id)])),
				),
			);
		}
		if (method === "POST" && route === "submissions/latest") {
			const ids = await body();
			if (!validIds(ids)) return invalidArgument();
			const entries = await forUser(actor);
			return json(
				Object.fromEntries(
					ids.flatMap((id) => {
						const entry = entries.find((s) => s.formId === id);
						return entry ? [[id, entry]] : [];
					}),
				),
			);
		}
		if (method === "POST" && route === "submissions/security-rid/bulk") {
			const ids = await body();
			if (!validIds(ids)) return invalidArgument();
			const entries = await Promise.all(
				ids.map((id) => kvGet<Submission>(submissions, id)),
			);
			if (entries.some((s) => s && !canManage(actor, s.userId)))
				return permissionDenied();
			return json(
				Object.fromEntries(
					entries
						.filter((s): s is Submission => Boolean(s))
						.map((s) => [s.rid, s.securityRid]),
				),
			);
		}
		if (
			method === "POST" &&
			(route === "submissions" ||
				(parts.length === 3 &&
					parts[0] === "submissions" &&
					parts[1] === "users"))
		) {
			const userId = challenge ? actor : (parts[2] ?? actor);
			if (!canManage(actor, userId)) return permissionDenied();
			return submit(
				actor,
				grant?.userId ?? userId,
				await body(),
				undefined,
				userId,
			);
		}
		if (parts[0] === "submissions" && parts[1]) {
			if (method === "POST" && parts.length === 3 && parts[2] === "update") {
				const raw = await body();
				return transaction(async () => {
					await pg`select pg_advisory_xact_lock(hashtext(${submissions}), hashtext(${parts[1]}))`;
					const entry = await kvGet<Submission>(submissions, parts[1]);
					if (!entry) return missing();
					if (!canManage(actor, entry.userId)) return permissionDenied();
					return submit(actor, entry.userId, raw, entry);
				});
			}
			if (download) {
				const entry = await kvGet<Submission>(submissions, parts[1]);
				if (
					!entry ||
					(entry.userId.startsWith("challenge:") && entry.userId !== actor) ||
					(challenge && entry.userId !== actor)
				)
					return missing();
				if (!canManage(actor, entry.userId)) return permissionDenied();
				const response = entry.responses
					.map(fileData)
					.find((data) => data?.inputId === parts[3]);
				const file =
					typeof response?.fileId === "string" &&
					(await kvGet<File>(files, response.fileId));
				return file
					? new Response(Buffer.from(file.content, "base64"), {
							headers: { "content-type": "application/octet-stream" },
						})
					: missing();
			}
		}
		const revokeForm =
			parts.length === 5 &&
			parts[0] === "forms" &&
			parts[2] === "users" &&
			parts[4] === "revoke";
		const revokeAll =
			parts.length === 3 && parts[0] === "user" && parts[2] === "revoke";
		const prevent =
			parts.length === 3 &&
			parts[0] === "users" &&
			parts[2] === "prevent-restricted-access-period";
		if (
			challenge ||
			method !== "PUT" ||
			(!revokeForm && !revokeAll && !prevent)
		)
			return undefined;
		const userId = revokeForm ? parts[3] : parts[1];
		if (!administers(userId)) return permissionDenied();
		if (prevent) {
			const ids = await body();
			if (!validIds(ids)) return invalidArgument();
			await kvSet(controls, userId, ids);
			return new Response(null, { status: 204 });
		}
		return transaction(async () => {
			const entries = await forUser(userId);
			for (const candidate of entries
				.filter((s) => !revokeForm || s.formId === parts[1])
				.sort((a, b) => a.rid.localeCompare(b.rid))) {
				await pg`select pg_advisory_xact_lock(hashtext(${submissions}), hashtext(${candidate.rid}))`;
				const entry = await kvGet<Submission>(submissions, candidate.rid);
				if (!entry || entry.revoked) continue;
				entry.revoked = true;
				entry.history.push({
					type: "revoked",
					timestamp: new Date().toISOString(),
					actor: currentUser().id,
				});
				await kvSet(submissions, entry.rid, entry);
			}
			return new Response(null, { status: 204 });
		});
	},
};
export default svc;
