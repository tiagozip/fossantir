import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";
import communications from "../services/pltcorp-communications";

const query = async (text: string, variables: Record<string, unknown> = {}) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ query: text, variables }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

const channelsQuery = `query CommunicationChannelsQuery {
	me { organization { enrollment { administratorCommunicationControls { disallowedCommunicationChannels { id _id } } _id } _id } _id }
	communicationChannelCategories { channels { id name description subscribed _id } _id }
}`;

const updateMutation = `mutation UpdateCommunicationChannels($subscribeTo: [String!]!, $unsubscribeFrom: [String!]!) {
	updateCommunicationChannelsSubscription(subscribeTo: $subscribeTo, unsubscribeFrom: $unsubscribeFrom) { subscribed _id }
}`;

const newsletter = async () => {
	const data = await query(channelsQuery);
	return data.communicationChannelCategories
		.flatMap((category: { channels: unknown[] }) => category.channels)
		.find((channel: { id: string }) => channel.id === "ANNOUNCEMENTS_GENERAL");
};

test("newsletter channel toggles through the client mutation", async () => {
	const data = await query(channelsQuery);
	expect(
		data.me.organization.enrollment.administratorCommunicationControls
			.disallowedCommunicationChannels,
	).toEqual([]);
	await query(updateMutation, {
		subscribeTo: ["ANNOUNCEMENTS_GENERAL"],
		unsubscribeFrom: [],
	});
	expect((await newsletter()).subscribed).toBe(true);
	const result = await query(updateMutation, {
		subscribeTo: [],
		unsubscribeFrom: ["ANNOUNCEMENTS_GENERAL"],
	});
	expect(result.updateCommunicationChannelsSubscription[0].subscribed).toBe(
		false,
	);
	expect((await newsletter()).subscribed).toBe(false);
});

test("unknown channel ids are ignored", async () => {
	await query(updateMutation, { subscribeTo: ["NOPE"], unsubscribeFrom: [] });
	expect((await newsletter()).subscribed).toBe(false);
});

test("rest prefix answers with a conjure 404", async () => {
	const url = new URL("http://localhost/palantir-communications/api/anything");
	const response = await communications.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	});
	const body = await response?.json();
	expect(response?.status).toBe(404);
	expect(body.errorName).toBe("Default:NotFound");
	expect(body.parameters.service).toBe("PltcorpCommunications");
});
