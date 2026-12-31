import { expect, test } from "bun:test";
import service from "../services/shared-state-streaming";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => input });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("artifacts, users, presentations and control transitions share persisted state", async () => {
	const artifactId = crypto.randomUUID(), presentationId = crypto.randomUUID(), userId = crypto.randomUUID();
	const initialFlags = await call("GET", "/shared-state-streaming/feature-flags");
	const initialMigration = await call("GET", "/shared-state-streaming/migration-status");
	const event = await call("PUT", "/shared-state-streaming/artifact-event", { artifactId, eventType: "edit", eventData: { text: "hello" } });
	expect(event.eventCount).toBe(1);
	const state = await call("GET", `/shared-state-streaming/artifact-state/${artifactId}`);
	expect(state.latestEvents[0].eventData.text).toBe("hello");
	expect((await call("GET", "/shared-state-streaming/active-artifacts?size=100")).artifacts.some((a: any) => a.artifactId === artifactId)).toBe(true);
	expect((await call("PUT", "/shared-state-streaming/trending-artifacts", { size: 100 })).artifacts.some((a: any) => a.artifactId === artifactId && a.eventCount === 1)).toBe(true);
	await call("PUT", "/shared-state-streaming/user-state", { userId, lastOnline: "2025-01-01T00:00:00Z" });
	expect((await call("GET", `/shared-state-streaming/user-state/${userId}`)).lastOnline).toBe("2025-01-01T00:00:00Z");
	for (const path of ["/shared-state-streaming/bulk-user-status", "/shared-state-streaming/bulk-user-status-v2"]) {
		expect((await call("PUT", path, { requests: [{ userId }] })).responses[0].lastOnline).toBe("2025-01-01T00:00:00Z");
	}
	const started = await call("PUT", "/shared-state-streaming/start-presentation", { artifactId, presentationId, clientId: "first" });
	expect(started.metadata.presentationId).toBe(presentationId);
	expect((await call("GET", `/shared-state-streaming/list-presentations/${artifactId}`)).presentations[0].presentationId).toBe(presentationId);
	expect((await call("GET", `/shared-state-streaming/list-presentations/${crypto.randomUUID()}`)).presentations).toEqual([]);
	const followers = await call("GET", `/shared-state-streaming/list-presentations-with-followers/${artifactId}`);
	expect(followers.presentations[0].presentationId).toBe(presentationId);
	expect(followers.followers[presentationId]).toEqual({});
	expect((await call("GET", "/shared-state-streaming/feature-flags")).activePresentationCount).toBe(initialFlags.activePresentationCount + 1);
	expect((await call("GET", "/shared-state-streaming/migration-status")).migratedArtifactCount).toBe(initialMigration.migratedArtifactCount + 1);
	const applied = await call("PUT", "/shared-state-streaming/apply-presentation-event", { presentationId, eventType: "edit", eventData: { value: 42 } });
	expect(applied.event.eventData.value).toBe(42);
	await call("PUT", "/shared-state-streaming/offer-control-presentation", { presentationId, offeredUser: userId });
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).offeredUser).toBe(userId);
	await call("PUT", "/shared-state-streaming/cancel-offer-control-presentation", { presentationId });
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).offeredUser).toBeNull();
	await call("PUT", "/shared-state-streaming/offer-control-presentation", { presentationId, offeredUser: userId });
	await call("PUT", "/shared-state-streaming/reject-offer-control-presentation", { presentationId });
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).offeredUser).toBeNull();
	await call("PUT", "/shared-state-streaming/offer-control-presentation", { presentationId, offeredUser: userId });
	const acceptedOffer = await call("PUT", "/shared-state-streaming/accept-offer-control-presentation", { presentationId, clientId: "second" });
	expect(acceptedOffer.metadata.presenter.clientId).toBe("second");
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).presenter.clientId).toBe("second");
	await call("PUT", "/shared-state-streaming/take-control-presentation", { presentationId, clientId: "third" });
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).requestedBy.clientId).toBe("third");
	await call("PUT", "/shared-state-streaming/cancel-take-control-presentation", { presentationId });
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).requestedBy).toBeNull();
	await call("PUT", "/shared-state-streaming/take-control-presentation", { presentationId, clientId: "third" });
	await call("PUT", "/shared-state-streaming/reject-take-control-presentation", { presentationId });
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).requestedBy).toBeNull();
	await call("PUT", "/shared-state-streaming/take-control-presentation", { presentationId, clientId: "third" });
	const acceptedTake = await call("PUT", "/shared-state-streaming/accept-take-control-presentation", { presentationId, acceptedPresenter: { userId, clientId: "third" } });
	expect(acceptedTake.metadata.presenter.userId).toBe(userId);
	expect((await call("GET", `/shared-state-streaming/presentation/${presentationId}`)).presenter.userId).toBe(userId);
	await call("PUT", "/shared-state-streaming/force-take-control-presentation", { presentationId, clientId: "fourth" });
	const result = await call("GET", `/shared-state-streaming/presentation/${presentationId}`);
	expect(result.presenter.clientId).toBe("fourth");
	expect(result.events[0].eventData.value).toBe(42);
	expect(result.events.map((item: { type: string }) => item.type)).toEqual([
		"event", "offer", "cancelOffer", "offer", "rejectOffer", "offer", "acceptOffer",
		"take", "cancelTake", "take", "rejectTake", "take", "acceptTake", "forceTake",
	]);
});
