import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet, migrate, pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { issueIntakeChallenge } from "../services/user-intake-submission";

beforeAll(loadServices);

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const binary = payload instanceof Uint8Array;
	const req = new Request(url, {
		method,
		body: binary ? payload : payload === undefined ? undefined : JSON.stringify(payload),
		headers: binary || payload === undefined ? undefined : { "content-type": "application/json" },
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const result = async (method: string, path: string, payload?: unknown) => {
	const response = await call(method, path, payload);
	expect(response.status).toBe(200);
	return response.json();
};

test("published forms, uploads, submission edits, per-user state and revocation round trip", async () => {
	await migrate();
	const provider = "ri.multipass..authentication-provider.password";
	const original = await kvGet("user-intake-configuration-v2", provider);
	try {
		const config = await result(
			"PUT",
			`/control-panel/api/user-intake/v2/providers/${provider}`,
			{
				form: {
					name: "Onboarding",
					sections: [
						{
							inputs: {
								name: { type: "text", text: { prompt: "Name" } },
								attachment: { type: "file", file: { prompt: "Proof" } },
							},
						},
					],
				},
				supplementalForms: [{ name: "Supplement", sections: [] }],
			},
		);
		expect(
			(
				await call(
					"PUT",
					`/control-panel/api/user-intake/v2/providers/${provider}/settings`,
					{
						publishedConfigurationVersion: config.version,
						minimumRequiredConfigurationVersion: config.version,
					},
				)
			).status,
		).toBe(204);
		const formId = config.form.form.id;
		const userId = crypto.randomUUID();
		const initial = await result("GET", "/multipass/api/user-intake/v2/forms");
		expect(initial.form.form.name).toBe("Onboarding");
		expect(initial.form.latestApprovedSubmission).toBeNull();
		const upload = await result(
			"POST",
			"/multipass/api/user-intake/v2/file",
			new Uint8Array([0, 1, 255]),
		);
		const payload = {
			configurationVersion: config.version,
			formId,
			responses: [
				{ type: "text", text: { inputId: "name", text: "Ada" } },
				{
					type: "file",
					file: {
						inputId: "attachment",
						fileId: upload.fileId,
						fileName: "tiny.bin",
						contentType: "application/octet-stream",
					},
				},
			],
			fileData: {},
		};
		const submissionRid = await result(
			"POST",
			"/multipass/api/user-intake/v2/submissions",
			payload,
		);
		expect(typeof submissionRid).toBe("string");
		expect(
			await kvGet("user-intake-submissions-v2", submissionRid),
		).toMatchObject({
			rid: submissionRid,
			userId: fallbackUser.id,
			formId,
			responses: payload.responses,
		});
		expect(await kvGet("user-intake-files-v2", upload.fileId)).toEqual({
			userId: fallbackUser.id,
			content: Buffer.from([0, 1, 255]).toString("base64"),
		});
		const latest = await result(
			"POST",
			"/multipass/api/user-intake/v2/submissions/latest",
			[formId, "missing"],
		);
		expect(latest[formId].rid).toBe(submissionRid);
		expect(latest.missing).toBeUndefined();
		expect(latest[formId].responses[0].text.text).toBe("Ada");
		const download = await call(
			"GET",
			`/multipass/api/user-intake/v2/submissions/${submissionRid}/input/attachment/file`,
		);
		expect(download.status).toBe(200);
		expect([...new Uint8Array(await download.arrayBuffer())]).toEqual([
			0, 1, 255,
		]);
		const update = {
			...payload,
			responses: [
				{ type: "text", text: { inputId: "name", text: "Grace" } },
				payload.responses[1],
			],
		};
		expect(
			await result(
				"POST",
				`/multipass/api/user-intake/v2/submissions/${submissionRid}/update`,
				update,
			),
		).toBe(submissionRid);
		expect(
			(
				await result(
					"POST",
					"/multipass/api/user-intake/v2/submissions/latest",
					[formId],
				)
			)[formId].responses[0].text.text,
		).toBe("Grace");
		expect(
			await kvGet("user-intake-submissions-v2", submissionRid),
		).toMatchObject({
			responses: update.responses,
			history: [
				{ type: "submitted", actor: fallbackUser.id },
				{ type: "updated", actor: fallbackUser.id },
			],
		});
		const security = await result(
			"POST",
			"/multipass/api/user-intake/v2/submissions/security-rid/bulk",
			[submissionRid, "missing"],
		);
		expect(security).toEqual({ [submissionRid]: submissionRid });
		const behalf = await result(
			"POST",
			`/multipass/api/user-intake/v2/submissions/users/${userId}`,
			payload,
		);
		const supplementalFormId = config.supplementalForms[0].form.id;
		const supplementalRid = await result(
			"POST",
			`/multipass/api/user-intake/v2/submissions/users/${userId}`,
			{ ...payload, formId: supplementalFormId, responses: [] },
		);
		const userState = await result(
			"GET",
			`/multipass/api/user-intake/v2/forms/user/${userId}`,
		);
		expect(userState.form.latestApprovedSubmission.rid).toBe(behalf);
		expect(userState.form.isUserAccessAllowed).toBe(true);
		const batch = await result(
			"POST",
			"/multipass/api/user-intake/v2/forms/batch",
			[userId, fallbackUser.id],
		);
		expect(batch[userId].form.latestApprovedSubmission.rid).toBe(behalf);
		expect(batch[fallbackUser.id].form.latestApprovedSubmission.rid).toBe(
			submissionRid,
		);
		expect(
			(
				await call(
					"PUT",
					`/multipass/api/user-intake/v2/forms/${formId}/users/${userId}/revoke`,
				)
			).status,
		).toBe(204);
		const revoked = await result(
			"GET",
			`/multipass/api/user-intake/v2/forms/user/${userId}`,
		);
		expect(revoked.form.isRevoked).toBe(true);
		expect(revoked.form.isUserAccessAllowed).toBe(false);
		expect(revoked.supplementalForms[0].latestApprovedSubmission.rid).toBe(
			supplementalRid,
		);
		expect(revoked.supplementalForms[0].isUserAccessAllowed).toBe(true);
		expect(
			(await call("PUT", `/multipass/api/user-intake/v2/user/${userId}/revoke`))
				.status,
		).toBe(204);
		const allRevoked = await result(
			"GET",
			`/multipass/api/user-intake/v2/forms/user/${userId}`,
		);
		expect(allRevoked.form.isRevoked).toBe(true);
		expect(allRevoked.supplementalForms[0].isRevoked).toBe(true);
		expect(allRevoked.supplementalForms[0].isUserAccessAllowed).toBe(false);
		expect(
			(await result("GET", "/multipass/api/user-intake/v2/forms")).form
				.isRevoked,
		).toBe(false);
		expect(
			(
				await call(
					"PUT",
					`/multipass/api/user-intake/v2/users/${userId}/prevent-restricted-access-period`,
					[formId],
				)
			).status,
		).toBe(204);
		expect(
			(
				await result(
					"GET",
					`/multipass/api/user-intake/v2/forms/user/${userId}`,
				)
			).form.restrictedAccessPeriodPrevented,
		).toBe(true);
		expect(
			(
				await call(
					"PUT",
					`/multipass/api/user-intake/v2/user/${fallbackUser.id}/revoke`,
				)
			).status,
		).toBe(204);
		expect(
			(await result("GET", "/multipass/api/user-intake/v2/forms")).form
				.isRevoked,
		).toBe(true);
		const stranger = {
			...fallbackUser,
			id: crypto.randomUUID(),
			isAdmin: false,
		};
		expect(
			(
				await userContext.run(stranger, () =>
					call("GET", `/multipass/api/user-intake/v2/forms/user/${userId}`),
				)
			).status,
		).toBe(403);
		expect(
			(
				await userContext.run(stranger, () =>
					call("POST", "/multipass/api/user-intake/v2/forms/batch", [userId]),
				)
			).status,
		).toBe(403);
		expect(
			(
				await userContext.run(stranger, () =>
					call(
						"GET",
						`/multipass/api/user-intake/v2/submissions/${submissionRid}/input/attachment/file`,
					),
				)
			).status,
		).toBe(403);
		for (const [method, path, body] of [
			["POST", `/multipass/api/user-intake/v2/submissions/${submissionRid}/update`, update],
			["POST", `/multipass/api/user-intake/v2/submissions/users/${userId}`, payload],
			["POST", "/multipass/api/user-intake/v2/submissions/security-rid/bulk", [submissionRid]],
			["PUT", `/multipass/api/user-intake/v2/user/${userId}/revoke`, undefined],
			["PUT", `/multipass/api/user-intake/v2/users/${userId}/prevent-restricted-access-period`, []],
		] as const) {
			expect((await userContext.run(stranger, () => call(method, path, body))).status).toBe(403);
		}
		expect((await result("POST", "/multipass/api/user-intake/v2/submissions/latest", [formId]))[formId].responses[0].text.text).toBe("Grace");
		expect((await result("GET", `/multipass/api/user-intake/v2/forms/user/${userId}`)).form.restrictedAccessPeriodPrevented).toBe(true);
		expect((await call("PUT", `/multipass/api/user-intake/v2/users/${userId}/prevent-restricted-access-period`, [])).status).toBe(204);
		expect((await result("GET", `/multipass/api/user-intake/v2/forms/user/${userId}`)).form.restrictedAccessPeriodPrevented).toBe(false);
		expect((await call("POST", "/multipass/api/user-intake/v2/submissions", {
			...payload,
			responses: [payload.responses[0], payload.responses[0]],
		})).status).toBe(400);
		expect(
			(
				await call("POST", "/multipass/api/user-intake/v2/submissions", {
					...payload,
					configurationVersion: -1,
				})
			).status,
		).toBe(400);
		expect(
			(
				await call("POST", "/multipass/api/user-intake/v2/submissions", {
					...payload,
					responses: [null],
				})
			).status,
		).toBe(400);
		expect(
			(
				await call("POST", "/multipass/api/user-intake/v2/submissions", {
					...payload,
					responses: [
						{
							type: "file",
							file: { inputId: "attachment", fileId: "missing" },
						},
					],
				})
			).status,
		).toBe(400);

		const challengeId = await issueIntakeChallenge(fallbackUser.id);
		const challengeForms = await result(
			"GET",
			`/multipass/api/user-intake/v2/challenge/${challengeId}/forms`,
		);
		expect(challengeForms.form.form.id).toBe(formId);
		expect(challengeForms.form.latestApprovedSubmission).toBeNull();
		const challengeFile = await result(
			"POST",
			`/multipass/api/user-intake/v2/challenge/${challengeId}/file`,
			new Uint8Array([42, 43]),
		);
		const challengePayload = {
			...payload,
			responses: [
				{
					type: "file",
					file: { inputId: "attachment", fileId: challengeFile.fileId },
				},
			],
		};
		const challengeRid = await result(
			"POST",
			`/multipass/api/user-intake/v2/challenge/${challengeId}/submissions`,
			challengePayload,
		);
		const challengeLatest = await result(
			"POST",
			`/multipass/api/user-intake/v2/challenge/${challengeId}/submissions/latest`,
			[formId],
		);
		expect(challengeLatest[formId].rid).toBe(challengeRid);
		expect(
			(
				await result(
					"GET",
					`/multipass/api/user-intake/v2/challenge/${challengeId}/forms`,
				)
			).form.latestApprovedSubmission.rid,
		).toBe(challengeRid);
		const challengeDownload = await call(
			"GET",
			`/multipass/api/user-intake/v2/challenge/${challengeId}/submissions/${challengeRid}/input/attachment/file`,
		);
		expect(challengeDownload.status).toBe(200);
		expect([...new Uint8Array(await challengeDownload.arrayBuffer())]).toEqual([
			42, 43,
		]);
		const activity = await result(
			"GET",
			`/multipass/api/user-intake/v2/challenge/${challengeId}/submissions/${challengeRid}/activity`,
		);
		expect(activity.values[0].type).toBe("submitted");
		expect(activity.values[0].actor).toBe(challengeLatest[formId].userId);
		expect(activity.nextPageToken).toBeNull();
		expect(await result("GET", `/multipass/api/user-intake/v2/challenge/${challengeId}/submissions/${challengeRid}/activity?pageToken=1`)).toEqual({ values: [], nextPageToken: null });
		expect((await call("GET", `/multipass/api/user-intake/v2/challenge/${challengeId}/submissions/${challengeRid}/activity?pageToken=-1`)).status).toBe(400);
		expect((await result("POST", "/multipass/api/user-intake/v2/submissions/latest", [formId]))[formId].rid).toBe(submissionRid);
		expect(
			(
				await call(
					"GET",
					`/multipass/api/user-intake/v2/challenge/${crypto.randomUUID()}/forms`,
				)
			).status,
		).toBe(404);
		const otherChallenge = await issueIntakeChallenge(fallbackUser.id);
		expect(
			await result(
				"POST",
				`/multipass/api/user-intake/v2/challenge/${otherChallenge}/submissions/latest`,
				[formId],
			),
		).toEqual({});
		expect(
			(
				await call(
					"POST",
					`/multipass/api/user-intake/v2/challenge/${otherChallenge}/submissions`,
					challengePayload,
				)
			).status,
		).toBe(400);
		expect(
			(
				await call(
					"POST",
					`/multipass/api/user-intake/v2/challenge/${challengeId}/submissions`,
					payload,
				)
			).status,
		).toBe(400);
		expect(
			(
				await call(
					"GET",
					`/multipass/api/user-intake/v2/challenge/${otherChallenge}/submissions/${challengeRid}/input/attachment/file`,
				)
			).status,
		).toBe(404);
		expect(
			(
				await call(
					"GET",
					`/multipass/api/user-intake/v2/submissions/${challengeRid}/input/attachment/file`,
				)
			).status,
		).toBe(404);
		await kvSet(
			"user-intake-challenges-v2",
			new Bun.CryptoHasher("sha256").update(otherChallenge).digest("hex"),
			{ userId: fallbackUser.id, expiresAt: 0 },
		);
		expect(
			(
				await call(
					"GET",
					`/multipass/api/user-intake/v2/challenge/${otherChallenge}/forms`,
				)
			).status,
		).toBe(404);
		expect(
			(
				await call("POST", "/multipass/api/user-intake/v2/submissions", {
					...payload,
					responses: [
						{ type: "text", text: { inputId: "unknown", text: "no" } },
					],
				})
			).status,
		).toBe(400);
		expect(
			(
				await userContext.run(stranger, () =>
					call(
						"GET",
						`/multipass/api/user-intake/v2/challenge/${challengeId}/forms`,
					),
				)
			).status,
		).toBe(404);
	} finally {
		await pg`delete from kv where namespace in ('user-intake-submissions-v2', 'user-intake-files-v2', 'user-intake-access-v2', 'user-intake-challenges-v2')`;
		if (original)
			await kvSet("user-intake-configuration-v2", provider, original);
		else
			await pg`delete from kv where namespace = 'user-intake-configuration-v2' and key = ${provider}`;
	}
});

test("regex validation computes full matches and rejects invalid expressions", async () => {
	expect(
		await result("POST", "/multipass/api/user-intake/v2/submission/regex", [
			{ inputId: "a", regex: "[A-Z]+", value: "ABC" },
			{ inputId: "b", regex: "[0-9]+", value: "not a number" },
		]),
	).toEqual([true, false]);
	expect(
		await result("POST", "/multipass/api/user-intake/v2/submission/regex", [
			{ regex: "[A-Z]+", value: "ABCdef" },
			{ regex: "[0-9]+", value: "123" },
		]),
	).toEqual([false, true]);
	expect(
		(
			await call("POST", "/multipass/api/user-intake/v2/submission/regex", [
				{ regex: "[", value: "x" },
			])
		).status,
	).toBe(400);
	expect(
		(
			await call("POST", "/multipass/api/user-intake/v2/submission/regex", [
				{ regex: "a", value: 123 },
			])
		).status,
	).toBe(400);
});

test("an administrator of one organization cannot reach intake forms of another", async () => {
	const { createOrganization, setOrganizationMembers } = await import("../lib/access");
	const tag = crypto.randomUUID();
	const [mine, other] = [createOrganization(`intake mine ${tag}`), createOrganization(`intake other ${tag}`)];
	const admin = { ...fallbackUser, id: `admin-${tag}`, username: `admin-${tag}` };
	const [colleague, outsider] = [`colleague-${tag}`, `outsider-${tag}`];
	setOrganizationMembers(mine.rid, [admin.id, colleague]);
	setOrganizationMembers(other.rid, [outsider]);
	const base = "/multipass/api/user-intake/v2";
	const rid = `ri.multipass.main.user-intake-submission.${tag}`;
	const file = crypto.randomUUID();
	await kvSet("user-intake-files-v2", file, { userId: outsider, content: Buffer.from("id card").toString("base64") });
	await kvSet("user-intake-submissions-v2", rid, { rid, userId: outsider, formId: "form", configurationVersion: 1, responses: [{ type: "file", file: { inputId: "proof", fileId: file } }], invokedAt: new Date().toISOString(), revoked: false, securityRid: rid, history: [] });
	const status = (method: string, path: string, payload?: unknown) => userContext.run(admin, async () => (await call(method, `${base}${path}`, payload)).status);
	expect(await status("GET", `/submissions/${rid}/input/proof/file`)).toBe(403);
	expect(await status("GET", `/forms/user/${outsider}`)).toBe(403);
	expect(await status("POST", "/forms/batch", [colleague, outsider])).toBe(403);
	expect(await status("POST", "/submissions/security-rid/bulk", [rid])).toBe(403);
	expect(await status("PUT", `/forms/form/users/${outsider}/revoke`)).toBe(403);
	expect(await status("PUT", `/user/${outsider}/revoke`)).toBe(403);
	expect(await status("PUT", `/users/${outsider}/prevent-restricted-access-period`, ["form"])).toBe(403);
	expect(await kvGet("user-intake-submissions-v2", rid)).toMatchObject({ revoked: false });
	expect(await status("GET", `/forms/user/${colleague}`)).toBe(200);
	expect(await status("PUT", `/user/${colleague}/revoke`)).toBe(204);
	expect((await call("GET", `${base}/submissions/${rid}/input/proof/file`)).status).toBe(200);
});
