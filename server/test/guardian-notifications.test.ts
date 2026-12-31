import { expect, test } from "bun:test";
import { currentUser, userContext } from "../lib/current-user";
import service, { isSubscribed } from "../services/guardian-notifications";

const call = async (action: string, repositoryRid: string) => {
	const url = new URL(`http://localhost/ai-fde/api/notifications/${action}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method: "POST", body: async () => repositoryRid });
	expect(response?.status).toBe(200);
};

test("guardian subscriptions belong to the caller and can be removed independently", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const first = { ...currentUser(), id: crypto.randomUUID() };
	const second = { ...first, id: crypto.randomUUID() };
	await userContext.run(first, () => call("subscribe", repositoryRid));
	expect(await isSubscribed(repositoryRid, first.id)).toBe(true);
	expect(await isSubscribed(repositoryRid, second.id)).toBe(false);
	await userContext.run(second, () => call("subscribe", repositoryRid));
	await userContext.run(first, () => call("unsubscribe", repositoryRid));
	expect(await isSubscribed(repositoryRid, first.id)).toBe(false);
	expect(await isSubscribed(repositoryRid, second.id)).toBe(true);
	await userContext.run(second, () => call("unsubscribe", repositoryRid));
	expect(await isSubscribed(repositoryRid, second.id)).toBe(false);
});
