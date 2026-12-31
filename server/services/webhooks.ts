import { assertAccess, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { byRid, me, scheduleFlush, type Webhook, webhooks } from "../lib/store";
import {
	canUseWebhook,
	checkWebhookSpec,
	forgetWebhook,
	invokeWebhook,
	listWebhookExecutions,
	setWebhookSpec,
	specUsesSecrets,
	WebhookRuntimeError,
	webhookUsesSecrets,
} from "../lib/webhook-runtime";
import { type Ctx, json, type Service } from "../router";

const denied = (message: string) =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "WebhooksService:PermissionDenied",
			message,
		},
		{ status: 403 },
	);

const notFound = () =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "WebhooksService:WebhookNotFound",
		},
		{ status: 404 },
	);

const findUsable = async (rid: string, operation?: string) => {
	const webhook = webhooks.find((item) => item.rid === rid);
	if (!webhook) return { response: notFound() };
	if (!(await canUseWebhook(webhook, operation)))
		return { response: denied("you cannot use this webhook") };
	return { webhook };
};

export { canUseWebhook };

export default {
	name: "webhooks",
	prefix: "/webhooks/api",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice("/webhooks/api".length);
		const { method } = ctx;
		if (path === "/webhooks" && method === "GET") {
			const parent = ctx.url.searchParams.get("parentFolderRid");
			const scoped = webhooks.filter(
				(webhook) => !parent || webhook.parentFolderRid === parent,
			);
			const usable = await Promise.all(scoped.map((webhook) => canUseWebhook(webhook)));
			return json({
				values: scoped.filter((_, index) => usable[index]),
				nextPageToken: null,
			});
		}
		const executeMatch = path.match(/^\/webhooks\/([^/]+)\/execute$/);
		if (executeMatch && method === "POST") {
			const found = await findUsable(executeMatch[1], WRITE);
			if (found.response) return found.response;
			const body = await ctx.body();
			const inputs = body?.inputs ?? {};
			if (typeof inputs !== "object" || inputs === null || Array.isArray(inputs))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "WebhooksService:InvalidExecutionInputs",
					},
					{ status: 400 },
				);
			try {
				return json(await invokeWebhook(executeMatch[1], inputs));
			} catch (error) {
				if (!(error instanceof WebhookRuntimeError)) throw error;
				return json(
					{
						errorCode: error.errorCode,
						errorName: error.errorName,
						message: error.message,
					},
					{ status: error.status },
				);
			}
		}
		const historyMatch = path.match(/^\/webhooks\/([^/]+)\/executions$/);
		if (historyMatch && method === "GET") {
			const found = await findUsable(historyMatch[1]);
			if (found.response) return found.response;
			return json({
				values: listWebhookExecutions(historyMatch[1]),
				nextPageToken: null,
			});
		}
		const match = path.match(/^\/webhooks\/([^/]+)$/);
		if (path !== "/webhooks" && !match) return undefined;
		const existingIndex = match ? webhooks.findIndex((w) => w.rid === match[1]) : -1;
		const existing = existingIndex >= 0 ? webhooks[existingIndex] : undefined;
		if (match && !existing) return notFound();
		if (existing && !(await canUseWebhook(existing, method === "GET" ? READ : WRITE)))
			return denied("you cannot use this webhook");
		if (existing && method === "GET") return json(existing);
		if (existing && method === "DELETE") {
			webhooks.splice(existingIndex, 1);
			forgetWebhook(existing.rid);
			scheduleFlush();
			return new Response(null, { status: 204 });
		}
		if (
			!(path === "/webhooks" && method === "POST") &&
			!(existing && method === "PUT")
		)
			return undefined;
		const body = await ctx.body();
		if (
			typeof body?.name !== "string" ||
			!body.name.trim() ||
			typeof body?.url !== "string" ||
			!URL.canParse(body.url) ||
			!["https:", "http:"].includes(new URL(body.url).protocol) ||
			(body.parentFolderRid !== undefined &&
				typeof body.parentFolderRid !== "string")
		)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "WebhooksService:InvalidWebhook",
				},
				{ status: 400 },
			);
		const parsedSpec =
			body.execution === undefined ? undefined : checkWebhookSpec(body.execution);
		if (parsedSpec && "error" in parsedSpec)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "WebhooksService:InvalidWebhook",
					message: parsedSpec.error,
				},
				{ status: 400 },
			);
		const admin = currentUser().isAdmin;
		if (!admin && parsedSpec && "spec" in parsedSpec && specUsesSecrets(parsedSpec.spec))
			return denied("only admins can use webhook secrets");
		if (
			!admin &&
			existing &&
			body.url !== existing.url &&
			body.execution === undefined &&
			webhookUsesSecrets(existing.rid)
		)
			return denied("only admins can change the url of a webhook that uses secrets");
		if (existing && !admin && existing.createdBy !== currentUser().id && webhookUsesSecrets(existing.rid))
			return denied("you cannot edit this webhook because it uses secrets");
		const parentFolderRid = body.parentFolderRid ?? existing?.parentFolderRid;
		if (parentFolderRid) {
			const parent = byRid(parentFolderRid);
			if (
				!parent ||
				!["compass-folder", "compass-project"].includes(parent.type)
			)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "WebhooksService:FolderNotFound",
					},
					{ status: 404 },
				);
			if (parentFolderRid !== existing?.parentFolderRid) await assertAccess(parentFolderRid, WRITE);
		}
		const timestamp = new Date().toISOString();
		const webhook: Webhook = {
			rid: existing?.rid ?? `ri.webhooks.main.webhook.${crypto.randomUUID()}`,
			name: body.name,
			url: body.url,
			parentFolderRid,
			createdBy: existing?.createdBy ?? me.id,
			createdAt: existing?.createdAt ?? timestamp,
			updatedAt: timestamp,
		};
		if (existing) {
			webhooks[existingIndex] = webhook;
		} else {
			webhooks.push(webhook);
		}
		if (parsedSpec && "spec" in parsedSpec)
			setWebhookSpec(webhook.rid, parsedSpec.spec);
		scheduleFlush();
		return json(webhook);
	},
} satisfies Service;
