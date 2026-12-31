import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { claim, createOrganization, setOrganizationMembers } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (
	method: string,
	path: string,
	input: unknown = {},
	headers?: Record<string, string>,
	raw?: Uint8Array,
) => {
	const url = new URL(`http://localhost/api${path}`);
	const req = new Request(url, {
		method,
		headers: headers ?? { "content-type": "application/json" },
		body: method === "GET" ? undefined : raw ? Buffer.from(raw) : JSON.stringify(input),
	});
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};

test("clips enforce source visibility on metadata, media, tokens and edits", async () => {
	const organization = createOrganization(`clip-source-${crypto.randomUUID()}`);
	const owner = { ...fallbackUser, id: `clip-owner-${crypto.randomUUID()}`, isAdmin: false };
	const viewer = { ...fallbackUser, id: `clip-viewer-${crypto.randomUUID()}`, isAdmin: false };
	setOrganizationMembers(organization.rid, [owner.id, viewer.id]);
	const sourceGid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	claim(sourceGid, "folder", owner);
	const { gid } = await userContext.run(owner, async () => (
		await call("POST", "/clips/create-image-clip", {
			name: "Restricted source image", sourceGid,
			media: { contentType: "image/png", media: Buffer.from("protected").toString("base64") },
		})
	).json());
	await userContext.run(viewer, async () => {
		expect((await (await call("PUT", "/clips/load-clip", { clipGid: gid })).json()).clip.name).toBe("Restricted source image");
		const media = await call("GET", `/clips/load-clip-media/${gid}`);
		expect(media.headers.get("cache-control")).toBe("private, no-store");
		expect(await media.text()).toBe("protected");
	});
	const { authToken } = await userContext.run(owner, async () => (
		await call("PUT", "/clips/maybe-create-auth-token-for-clip", { clipGid: gid })
	).json());
	setOrganizationMembers(organization.rid, [owner.id]);
	await userContext.run(viewer, async () => {
		expect((await call("PUT", "/clips/load-clip", { clipGid: gid })).status).toBe(404);
		expect((await call("PUT", "/clips/load-thumbnail", { clipGid: gid })).status).toBe(404);
		expect((await call("GET", `/clips/load-clip-media/${gid}?authToken=${authToken}`)).status).toBe(404);
		expect((await call("GET", `/clips/load-clip-media-with-cookie/${gid}`)).status).toBe(404);
		expect(await (await call("PUT", "/clips/bulk-load-clip-metadata", { clipGids: [gid] })).json()).toEqual({ clips: {} });
		expect(await (await call("PUT", "/clips/get-clip-permissions", { clipGids: [gid] })).json()).toEqual({ permissions: {} });
		const search = await (await call("PUT", "/clips/search-clips", { andQueries: { stringQuery: { queryString: "Restricted source image" } } })).json();
		expect(search.clips).toEqual([]);
		expect((await call("POST", "/clips/create-text-clip", { name: "Forbidden", sourceGid })).status).toBe(404);
	});
	setOrganizationMembers(organization.rid, []);
	await userContext.run(owner, async () => {
		expect((await call("PUT", "/clips/edit-clips", { requests: [{ clipGid: gid, name: "Forbidden" }] })).status).toBe(404);
		expect((await call("PUT", "/clips/create-clip-versions", { requests: [{ clipGid: gid }] })).status).toBe(404);
		expect((await call("DELETE", "/clips/delete-clip", { clipGid: gid })).status).toBe(404);
	});
	setOrganizationMembers(organization.rid, [owner.id]);
	await userContext.run(owner, async () => {
		expect((await (await call("PUT", "/clips/load-clip", { clipGid: gid })).json()).clip.name).toBe("Restricted source image");
		expect((await (await call("PUT", "/clips/list-version-ids", { clipGid: gid })).json()).versions).toHaveLength(1);
		expect((await call("DELETE", "/clips/delete-clip", { clipGid: gid })).status).toBe(200);
	});
	setOrganizationMembers(organization.rid, []);
});

test("clips persist captures, media, versions, and search across prefixes", async () => {
	const sourceGid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const media = Buffer.from("clip-image-v1").toString("base64");
	const { gid } = await (
		await call("POST", "/clips/create-image-clip", {
			name: "Chart",
			description: "Quarterly activity",
			sourceGid,
			media: { contentType: "image/png", media },
		})
	).json();
	const { gid: textGid } = await (
		await call("POST", "/clips/create-text-clip", {
			name: "Summary",
			sourceGid,
			isPersonal: true,
			producerMetadata: { step: 1 },
		})
	).json();
	const { gid: videoGid } = await (
		await call(
			"POST",
			`/clips/create-video-clip?referencedGids=${sourceGid}&referencedGids=${textGid}`,
			{},
			{
				name: "Demo",
				"source-gid": sourceGid,
				"clip-content-type": "video/mp4",
				"producer-metadata": JSON.stringify({ frameRate: 24 }),
			},
			new TextEncoder().encode("video-bytes"),
		)
	).json();
	const video = await (
		await call("PUT", "/clips/load-clip", { clipGid: videoGid })
	).json();
	expect(video.clip.producerMetadata).toEqual({ frameRate: 24 });
	expect(video.clip.referencedGids).toEqual([sourceGid, textGid]);
	const stored = await kvGet<{
		entries: [string, { captures: { producerMetadata: unknown }[] }][];
	}>("clips", "clips");
	expect(stored?.entries.find(([key]) => key === videoGid)?.[1].captures[0].producerMetadata).toEqual({ frameRate: 24 });
	expect(
		(
			await (
				await call("PUT", "/clips/bulk-load-clip-metadata", {
					clipGids: [gid, textGid, "missing"],
				})
			).json()
		).clips[gid].name,
	).toBe("Chart");
	expect(
		(
			await (
				await call("PUT", "/clips/load-clip-metadata-for-source", { sourceGid })
			).json()
		).clips,
	).toHaveLength(3);
	expect(
		(
			await (
				await call("PUT", "/clips/search-clips", {
					andQueries: {
						clipSource: { sourceGidQueryString: sourceGid },
						clipType: ["IMAGE_CLIP"],
						stringQuery: { queryString: "*charT*", queryField: "ANY" },
					},
				})
			).json()
		).clips.map((c: { gid: string }) => c.gid),
	).toEqual([gid]);
	expect(
		(
			await (
				await call("PUT", "/clips/source-has-restricted-view", { sourceGid })
			).json()
		).hasRestrictedView,
	).toBe(false);
	await kvSet("row-level-policy-service", "restricted-views", {
		entries: [["ri.gps.main.restricted-view.clip", { datasetRid: sourceGid }]],
	});
	expect(
		(
			await (
				await call("PUT", "/clips/source-has-restricted-view", { sourceGid })
			).json()
		).hasRestrictedView,
	).toBe(true);
	await kvSet("clips", "settings", { restrictedViewsEnabled: true });
	expect(
		(await (await call("GET", "/clips/settings")).json())
			.restrictedViewsEnabled,
	).toBe(true);
	const noMatches = await (await call("PUT", "/clips/search-clips", {
		andQueries: {
			clipSource: { sourceGidQueryString: sourceGid },
			stringQuery: { queryString: "*not in this source*", queryField: "ANY" },
		},
	})).json();
	expect(noMatches.clips).toEqual([]);
	const search = await (await call("PUT", "/clips/search-clips", {
		andQueries: { clipSource: { sourceGidQueryString: sourceGid } },
	})).json();
	const image = search.clips.find((clip: { gid: string }) => clip.gid === gid);
	expect(image.properties).toMatchObject({ clipGid: gid, isMedialess: false });
	expect(image.capture).toMatchObject({ clipGid: gid, version: image.latestVersion, created: image.properties.created });
	expect(image.capture).not.toHaveProperty("media");
	expect(search.clips.find((clip: { gid: string }) => clip.gid === textGid).properties.isMedialess).toBe(true);
	const searchPage = async (pageToken?: string) => (
		await call("PUT", "/clips/search-clips", {
			andQueries: { clipSource: { sourceGidQueryString: sourceGid } },
			sort: [{ field: "NAME", order: "DESCENDING" }],
			pageSize: 2,
			pageToken,
		})
	).json();
	const firstPage = await searchPage();
	expect(firstPage.clips.map((clip: { gid: string }) => clip.gid)).toEqual([textGid, videoGid]);
	const lastPage = await searchPage(firstPage.pageToken);
	expect(lastPage.clips.map((clip: { gid: string }) => clip.gid)).toEqual([gid]);
	expect(lastPage).not.toHaveProperty("pageToken");
	const textVersion = (
		await (
			await call("PUT", "/clips/list-version-ids", { clipGid: textGid })
		).json()
	).versions[0];
	await call("PUT", "/clips/edit-imageless-capture", {
		clipGid: textGid,
		version: textVersion,
		producerMetadata: { step: 2 },
		referencedGids: [sourceGid],
	});
	expect(
		(await (await call("PUT", "/clips/load-clip", { clipGid: textGid })).json())
			.clip.producerMetadata,
	).toEqual({ step: 2 });
	const v2 = await (
		await call("PUT", "/clips/create-clip-versions", {
			requests: [
				{
					clipGid: gid,
					media: {
						contentType: "image/png",
						media: Buffer.from("clip-image-v2").toString("base64"),
					},
				},
			],
		})
	).json();
	const versions = (
		await (
			await call("PUT", "/clips/list-version-ids", { clipGid: gid })
		).json()
	).versions;
	expect(versions).toHaveLength(2);
	expect(versions[1]).toBe(v2.updatedVersions[gid]);
	expect(
		(
			await (
				await call("PUT", "/clips/list-capture-metadata", { clipGid: gid })
			).json()
		).captures,
	).toHaveLength(2);
	expect(
		await (await call("GET", `/clips/load-clip-media/${gid}`)).text(),
	).toBe("clip-image-v2");
	expect(
		await (
			await call(
				"GET",
				`/clips/load-clip-media-with-cookie/${gid}?version=${versions[0]}`,
			)
		).text(),
	).toBe("clip-image-v1");
	expect(
		await (await call("GET", `/clips/load-clip-media/${videoGid}`)).text(),
	).toBe("video-bytes");
	expect(
		(
			await (
				await call("PUT", "/clips/load-thumbnail", { clipGid: gid })
			).json()
		).thumbnail,
	).toBe(Buffer.from("clip-image-v2").toString("base64"));
	const malformed = await call("PUT", "/clips/edit-clips", {
		requests: [{ clipGid: gid, name: "Should not be saved" }, null],
	});
	expect(malformed.status).toBe(400);
	const beforeEdit = await (await call("PUT", "/clips/load-clip", { clipGid: gid })).json();
	expect(beforeEdit.clip.name).toBe("Chart");
	await call("PUT", "/clips/edit-clips", {
		requests: [{ clipGid: gid, name: "Renamed Chart" }],
	});
	await call("PUT", "/clips/update-is-personal", {
		clipGid: gid,
		isPersonal: true,
	});
	const loaded = await (
		await call("PUT", "/clips/load-clip", { clipGid: gid })
	).json();
	expect([loaded.clip.name, loaded.clip.isPersonal]).toEqual([
		"Renamed Chart",
		true,
	]);
	expect(
		(
			await (
				await call("PUT", "/clips/get-clip-permissions", { clipGids: [gid] })
			).json()
		).permissions[gid],
	).toContain("OWN");
	expect((await (await call("PUT", "/clips/refresh-clip", { clipGid: gid })).json()).media).toBe(Buffer.from("clip-image-v2").toString("base64"));
	expect(await (await call("PUT", "/clips/refresh-clip", { clipGid: gid, version: versions[0] })).json()).toEqual({ contentType: "image/png", media });
	const { authToken } = await (
		await call("PUT", "/clips/maybe-create-auth-token-for-clip", {
			clipGid: gid,
		})
	).json();
	expect((await (await call("PUT", "/clips/maybe-create-auth-token-for-clip", { clipGid: gid })).json()).authToken).toBe(authToken);
	await userContext.run(
		{ ...fallbackUser, id: "viewer", isAdmin: false },
		async () => {
			expect((await call("GET", `/clips/load-clip-media/${gid}`)).status).toBe(
				404,
			);
			expect(
				await (
					await call(
						"GET",
						`/clips/load-clip-media/${gid}?authToken=${authToken}`,
					)
				).text(),
			).toBe("clip-image-v2");
		},
	);
	await call("PUT", "/clips/revoke-auth-token-for-clip", { clipGid: gid });
	await userContext.run(
		{ ...fallbackUser, id: "viewer", isAdmin: false },
		async () => {
			expect(
				(
					await call(
						"GET",
						`/clips/load-clip-media/${gid}?authToken=${authToken}`,
					)
				).status,
			).toBe(404);
		},
	);
	await call("DELETE", "/clips/delete-capture", {
		clipGid: gid,
		version: versions[0],
	});
	expect(
		(
			await (
				await call("PUT", "/clips/list-version-ids", { clipGid: gid })
			).json()
		).versions,
	).toEqual([versions[1]]);
	const direct = new URL("http://localhost/clips2/api/clips/load-clip");
	const loadViaAlias = () => dispatch(new Request(direct, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ clipGid: textGid }),
	}), direct, direct.pathname);
	const aliasResponse = await loadViaAlias();
	if (!aliasResponse) throw new Error("unhandled clip alias");
	expect((await aliasResponse.json()).clip.capture.version).toBe(textVersion);
	await call("DELETE", "/clips/delete-clip", { clipGid: textGid });
	expect((await loadViaAlias())?.status).toBe(404);
});
