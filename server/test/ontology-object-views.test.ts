import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";

const query = `query ObjectFromUrlParamQuery($objectRid: RID!, $branchIdentifier: GlobalBranchIdentifierInput!) {
  defaultOrGlobalBranch(identifier: $branchIdentifier) {
    _id
    object(rid: $objectRid) {
      primaryKey {
        ... on ObjectProperty_Integer {
          intValue: value {
            value
          }
        }
      }
      title
      _id
    }
  }
}`;

const run = async (objectRid: string) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { op: query },
			requests: [
				{
					hash: "op",
					variables: { objectRid, branchIdentifier: { defaultBranch: true } },
				},
			],
		}),
	});
	return JSON.parse((await response?.text())?.trim().slice(5) ?? "").data;
};

test("an empty object rid resolves to a null object instead of a synthesized primary key", async () => {
	const data = await run("");
	expect(data.defaultOrGlobalBranch.object).toBeNull();
});

test("an unknown object rid resolves to a null object", async () => {
	const data = await run("ri.phonograph2-objects.main.object.flights.999999");
	expect(data.defaultOrGlobalBranch.object).toBeNull();
});

test("a real object rid resolves its integer primary key", async () => {
	const data = await run("ri.phonograph2-objects.main.object.flights.1");
	expect(data.defaultOrGlobalBranch.object.primaryKey.intValue.value).toBe(1);
});

test("project point of contact principals always carry a non-null display name", async () => {
	const url = new URL("http://localhost/graphql-gateway/api/graphql");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			query:
				"query($rid: RID!){ resourceMetadata(rid:$rid){ projectSettings{ contactInformation{ primaryContact{ principal{ id displayName } } } } } }",
			variables: { rid: "ri.compass.main.folder.proj-demo" },
		}),
	});
	const text = (await response?.text()) ?? "";
	const line = text.split("\n").find((l) => l.startsWith("data:"));
	const data = JSON.parse(line?.slice(5) ?? text).data;
	const principal =
		data.resourceMetadata.projectSettings.contactInformation.primaryContact
			.principal;
	expect(typeof principal.displayName).toBe("string");
	expect(principal.displayName.length).toBeGreaterThan(0);
	expect(principal.displayName.toLowerCase()).toBe("admin");
});
