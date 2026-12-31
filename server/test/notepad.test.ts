import { expect, test } from "bun:test";
import { slateNodesToInsertDelta, yTextToSlateElement } from "@slate-yjs/core";
import type { ServerWebSocket } from "bun";
import * as Y from "yjs";
import { completeField } from "../lib/gql-synth";
import gateway from "../services/graphql-gateway";
import resourceRenderer from "../services/resource-renderer";
import notepad, {
	documentHash2,
	flushNotepads,
	type NotepadSocketData,
	notepadGraphql,
	notepadWebsocket,
	setNotepadLocked,
} from "../services/notepad";

const request = async (path: string, method = "GET", payload = {}) => {
	const url = new URL(`http://localhost/notepad/api${path}`);
	const req = new Request(url, { method });
	const response = await notepad.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const fakeSocket = (rid: string, userId: string, messages: string[]) =>
	({
		data: { notepadRid: rid, userId },
		send: (message: string) => messages.push(message),
		close: () => {},
	}) as unknown as ServerWebSocket<NotepadSocketData>;

const lastOfType = (messages: string[], type: string) =>
	messages
		.map((message) => JSON.parse(message))
		.filter((message) => message.type === type)
		.at(-1);

const contents = (text: string) =>
	JSON.stringify([{ type: "paragraph", children: [{ text }] }]);

test("notepad collaboration stores edits, acknowledges peers, reconnects, and rejects partial corrupt writes", async () => {
	const created = await (
		await request("/notepad/createCompassNotepad", "PUT", {
			notepadName: "collaboration test",
			contents: contents("before"),
		})
	).json();
	const rid = created.createdNotepadRid;
	const messages: string[] = [];
	const socket = {
		data: { notepadRid: rid },
		send: (message: string) => messages.push(message),
		close: () => {},
	} as unknown as ServerWebSocket<NotepadSocketData>;
	notepadWebsocket.open(socket);
	const initial = JSON.parse(messages[0]).initialDocument;
	expect(initial.documentSchemaVersion).toBe("SLATE_YJS_CORE_1_0_2");
	const document = new Y.Doc();
	Y.applyUpdate(document, Buffer.from(initial.document.document, "base64"));
	const root = document.get("content", Y.XmlText);
	const vector = Y.encodeStateVector(document);
	document.transact(() => {
		root.delete(0, root.length);
		root.applyDelta(slateNodesToInsertDelta(JSON.parse(contents("after"))));
	});
	const update = Buffer.from(Y.encodeStateAsUpdate(document, vector)).toString(
		"base64",
	);
	expect(
		(
			await request(`/notepad/${rid}/applyDocumentUpdates`, "POST", {
				updates: [update, "invalid"],
				updateId: "bad",
			})
		).status,
	).toBe(400);
	expect((await (await request(`/notepad/${rid}`)).json()).contents).toBe(
		contents("before"),
	);
	expect(
		(
			await request(`/notepad/${rid}/applyDocumentUpdates`, "POST", {
				updates: [update],
				updateId: "good",
			})
		).status,
	).toBe(200);
	expect((await (await request(`/notepad/${rid}`)).json()).contents).toBe(
		contents("after"),
	);
	expect(lastOfType(messages, "documentUpdates").documentUpdates.updateId).toBe(
		"good",
	);
	notepadWebsocket.message(socket, JSON.stringify({ type: "pingMessage" }));
	expect(JSON.parse(messages.at(-1) ?? "{}").type).toBe("pongMessage");
	notepadWebsocket.close(socket);
	notepadWebsocket.open(socket);
	const reconnect = new Y.Doc();
	Y.applyUpdate(
		reconnect,
		Buffer.from(
			lastOfType(messages, "initialDocument").initialDocument.document.document,
			"base64",
		),
	);
	expect(Buffer.from(Y.encodeStateAsUpdate(reconnect))).toEqual(
		Buffer.from(Y.encodeStateAsUpdate(document)),
	);
	setNotepadLocked(rid, true);
	expect(
		(
			await request(`/notepad/${rid}/applyDocumentUpdates`, "POST", {
				updates: [update],
			})
		).status,
	).toBe(403);
	expect(notepadGraphql(rid)?.isLocked).toBe(true);
	notepadWebsocket.close(socket);
	document.destroy();
	reconnect.destroy();
});

test("checkpoints, copies, and settings use the client's request envelopes", async () => {
	const rid = (
		await (
			await request("/notepad/createCompassNotepad", "PUT", {
				notepadName: "history test",
				contents: contents("first"),
			})
		).json()
	).createdNotepadRid;
	await request(`/notepad/${rid}/notepad-version`, "PUT", {
		newContents: contents("first"),
		versionName: "checkpoint",
	});
	await request(`/notepad/${rid}/notepad-version`, "PUT", {
		newContents: contents("second"),
		versionName: "later",
	});
	expect(notepadGraphql(rid)?.versions.values.map((v) => v.name)).toEqual([
		"later",
		"checkpoint",
	]);
	await request("/notepad/revert-to-version", "POST", {
		notepadRid: rid,
		version: 1,
	});
	expect((await (await request(`/notepad/${rid}`)).json()).contents).toBe(
		contents("first"),
	);
	const copy = await (
		await request(`/notepad/${rid}/copy`, "POST", { notepadName: "copy" })
	).json();
	expect(
		(await (await request(`/notepad/${copy.createdNotepadRid}`)).json())
			.contents,
	).toBe(contents("first"));
	await request(`/notepad/settings/${rid}`, "PUT", {
		notepadRid: rid,
		settings: {
			printOptions: {
				orientation: "LANDSCAPE",
				pageSize: { type: "preset", preset: "A4" },
				pageNumbersConfig: null,
			},
		},
	});
	expect(notepadGraphql(rid)?.printOptions.pageSize).toBe("A4");
	expect(notepadGraphql(rid)?.printOptions.orientation).toBe("LANDSCAPE");
	expect(notepadGraphql(rid)?.printOptions.pageNumbersConfig).toBeNull();
});

test("GraphQL retains an explicitly disabled page-number configuration", () => {
	const field = {
		name: "printOptions",
		alias: "",
		selections: [
			{
				name: "pageNumbersConfig",
				alias: "",
				selections: [{ name: "format", alias: "" }],
			},
		],
	};
	const result = completeField(field, { pageNumbersConfig: null }) as {
		pageNumbersConfig: unknown;
	};
	expect(result.pageNumbersConfig).toBeNull();
});

test("notepad metadata queries sharing a name retain their hash-specific selections", async () => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const rid = "ri.notepad.main.notepad.welcome";
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({
			requests: [
				{ name: "NotepadResourceMetadataQuery", variables: { rid } },
				{
					name: "NotepadResourceMetadataQuery",
					hash: "41a6945129ca2f9644baa5e64ed6b3dcc024aaeb71d2833ed1cf350edd71f75e",
					variables: { rid, _ridIsMissing: false },
				},
			],
		}),
	});
	const messages = (await response?.text())
		?.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	expect(messages?.[0].data.resourceMetadata.name).toBe("Welcome");
	expect(messages?.[0].data.resourceMetadata._id).toBe(
		messages?.[1].data.resourceMetadata._id,
	);
	expect(
		messages?.[1].data.resourceMetadata.resource.printOptions.pageSize,
	).toBe("LETTER");
	expect(
		messages?.[1].data.resourceMetadata.resource.permissions.canExport,
	).toBe(true);
});

test("notepad templates are created, published, generated, copied and exposed through graphql", async () => {
	const created = await (
		await request("/notepad/createNotepadTemplate", "PUT", {
			notepadTemplateName: "quarterly template",
			contents: contents("template body"),
		})
	).json();
	const templateRid = created.createdNotepadTemplateRid;
	expect(templateRid).toStartWith("ri.notepad.main.notepad-template.");

	const loaded = await (
		await request(`/notepad/template/${templateRid}`)
	).json();
	expect(loaded.version).toBe(1);
	expect(
		await (await request(`/notepad/publishedTemplates/${templateRid}`)).json(),
	).toEqual([]);

	const updated = await (
		await request("/notepad/template/updateTemplateParameters", "PUT", {
			notepadTemplateRid: templateRid,
			templateParameters: [{ name: "customer", parameterType: "STRING" }],
			version: 1,
		})
	).json();
	expect(updated.newVersion).toBe(2);

	await request(`/notepad/publishTemplate/${templateRid}`, "PUT", {
		notepadContentVersion: 1,
		versionName: "first",
		templatePublishVersion: 1,
		templateParameters: [{ name: "customer", parameterType: "STRING" }],
	});
	await request(`/notepad/${loaded.notepadRid}/notepad-version`, "PUT", {
		newContents: contents("changed after publish"),
		versionName: "later",
		versionType: "NAMED",
	});
	const published = await (
		await request(`/notepad/publishedTemplates/${templateRid}`)
	).json();
	expect(published).toHaveLength(1);
	expect(published[0].versionName).toBe("first");
	expect(published[0].templateParameters[0].name).toBe("customer");

	const generatedRid = await (
		await request("/notepad/template/generateNotepadFromTemplate/v3", "PUT", {
			notepadTemplateRid: templateRid,
			parameters: {},
			generatedNotepadName: "generated from template",
			templatePublishVersion: { specifiedVersion: 1, type: "specifiedVersion" },
		})
	).json();
	const generated = await (await request(`/notepad/${generatedRid}`)).json();
	expect(generated.name).toBe("generated from template");
	expect(generated.contents).toContain("template body");
	expect(generated.contents).not.toContain("changed after publish");

	const temporaryRid = await (
		await request(
			"/notepad/template/generateTemporaryNotepadFromTemplate/v2",
			"PUT",
			{
				notepadTemplateRid: templateRid,
				templatePublishVersion: 1,
				parameters: {},
			},
		)
	).json();
	const temporary = await (
		await request(`/temp-notepad/${temporaryRid}`)
	).json();
	expect(temporary.contents).toContain("template body");

	const copy = await (
		await request(`/notepad/template/${templateRid}/copy`, "POST", {
			notepadName: "template copy",
		})
	).json();
	expect(copy.createdNotepadTemplateRid).not.toBe(templateRid);
	const copied = await (
		await request(`/notepad/template/${copy.createdNotepadTemplateRid}`)
	).json();
	expect(copied.templateParameters[0].name).toBe("customer");

	const response = await gateway.handle({
		req: new Request("http://localhost/graphql-gateway/api/bulk", {
			method: "POST",
		}),
		url: new URL("http://localhost/graphql-gateway/api/bulk"),
		path: "/graphql-gateway/api/bulk",
		method: "POST",
		body: async () => ({
			requests: [
				{
					name: "ViewNotepadTemplateRouteQuery",
					variables: { notepadTemplateRid: templateRid },
				},
				{
					name: "NotepadTemplateVersionsQuery",
					variables: { rid: templateRid },
				},
			],
		}),
	});
	const messages = (await response?.text())
		?.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	const view = messages?.[0].data.resourceMetadata.resource;
	expect(view.notepad.rid).toBe(loaded.notepadRid);
	expect(view.notepad.permissions.canExport).toBe(true);
	expect(
		messages?.[1].data.resourceMetadata.resource.publishedVersions[0].version,
	).toBe(1);
});

test("notepad documents survive a restart of the in-memory maps", async () => {
	const created = await (
		await request("/notepad/createCompassNotepad", "PUT", {
			notepadName: "persisted notepad",
			contents: contents("persist me"),
		})
	).json();
	await flushNotepads();
	const { pg } = await import("../db");
	const rows =
		await pg`select value from kv where namespace = 'notepad' and key = ${created.createdNotepadRid}`;
	expect(rows).toHaveLength(1);
	expect(JSON.stringify(rows[0].value)).toContain("persist me");
});

test("notepad service covers document v2, links, config, migrations, media, export and version pagination", async () => {
	const created = await (
		await request("/notepad/document", "POST", {
			notepadName: "document v2 test",
			document: {
				children: [
					{
						type: "textBlock",
						textBlock: {
							type: "HEADING_ONE",
							inlines: [{ type: "text", text: { text: "Heading" } }],
						},
					},
					{
						type: "listBlock",
						listBlock: {
							type: "BULLETED",
							items: [{ nestLevel: 0, inlines: [{ text: "item" }] }],
						},
					},
				],
			},
		})
	).json();
	const rid = created.createdNotepadRid;
	const document = await (
		await request(`/notepad/document/v2/${rid}`, "POST", {})
	).json();
	expect(document.document.children.map((block: { type: string }) => block.type)).toEqual([
		"textBlock",
		"list",
	]);

	await request(`/notepad/document/${rid}`, "POST", {
		document: {
			children: [
				{
					type: "slateBlock",
					slateBlock: {
						type: "custom-section",
						config: { sectionTypeId: "widget" },
						children: [{ text: "widget text" }],
					},
				},
			],
		},
	});
	const edited = await (await request(`/notepad/${rid}`)).json();
	expect(edited.contents).toContain("custom-section");
	const preview = await (
		await request(`/notepad/document/preview/${rid}`, "POST", {
			contents: contents("preview only"),
		})
	).json();
	expect(preview.contents).toBe(contents("preview only"));
	expect((await (await request(`/notepad/${rid}`)).json()).contents).toContain(
		"custom-section",
	);

	await request("/notepad/updateNotepadLinks", "PUT", {
		notepadRid: rid,
		links: [{ objectId: "maya", owningRid: rid, title: "Maya" }],
	});
	expect(await (await request(`/notepad/links/${rid}`)).json()).toHaveLength(1);
	expect(
		(
			await (
				await request("/notepad/getNotepadLinksWithMetadata/maya")
			).json()
		).values[0].title,
	).toBe("Maya");

	await request("/notepad/config/namespace/demo", "PUT", { namespaceConfig: { rowGeneratorConfig: { maxInTopLevelGenerator: 5 } } });
	expect(await (await request("/notepad/config/namespace/demo")).json()).toEqual({
		type: "namespaceConfig",
		namespaceConfig: { rowGeneratorConfig: { maxInTopLevelGenerator: 5 } },
	});
	expect(
		(
			await (
				await request("/notepad/getCompatibleDocumentSchemaVersions", "PUT", {
					targetDocumentSchemaVersion: "SLATE_YJS_CORE_1_0_2",
				})
			).json()
		).documentSchemaVersions,
	).toEqual(["SLATE_YJS_CORE_1_0_2"]);
	await request("/notepad/document/migration", "POST", {
		notepadRid: rid,
		targetDocumentSchemaVersion: "SLATE_YJS_CORE_1_0_2",
	});
	expect(await (await request(`/notepad/${rid}/documentSchemaVersion`)).json()).toBe(
		"SLATE_YJS_CORE_1_0_2",
	);

	await request(`/notepad/${rid}/notepad-version`, "PUT", {
		newContents: contents("v1"),
		versionName: "v1",
	});
	await request(`/notepad/${rid}/notepad-version`, "PUT", {
		newContents: contents("v2"),
		versionName: "v2",
	});
	const page = await (
		await request(`/notepad-versions/${rid}?pageSize=1`)
	).json();
	expect(page.values).toHaveLength(1);
	expect(page.nextPageToken).toBe("1");

	const exportJobRid = await (
		await request("/notepad/export/word", "POST", { notepadRid: rid })
	).json();
	expect(exportJobRid).toStartWith("ri.notepad.main.export-job.");
	expect(
		(
			await (
				await request(`/notepad/export/word/status/${exportJobRid}`)
			).json()
		).status,
	).toBe("COMPLETED");
	expect((await request(`/notepad/export/word/${exportJobRid}`)).headers.get("content-type")).toContain(
		"wordprocessingml",
	);
});

test("pdf export renders a preview the webpage renderer can poll and download", async () => {
	const created = await (
		await request("/notepad/createCompassNotepad", "PUT", {
			notepadName: "Pdf export",
			contents: JSON.stringify([
				{ type: "paragraph", children: [{ text: "Printable line" }] },
			]),
		})
	).json();
	const rid = created.createdNotepadRid;
	const previewRid = await (
		await request(`/notepad/render/${rid}`, "PUT", {
			renderOptions: { exportFormat: "PDF", markingIds: [] },
		})
	).json();
	expect(previewRid).toStartWith("ri.resource-renderer.main.preview.");
	const render = async (suffix: string) => {
		const url = new URL(
			`http://localhost/resource-renderer/api/render/${previewRid}/${suffix}`,
		);
		const response = await resourceRenderer.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method: "GET",
			body: async () => undefined,
		});
		if (!response) throw new Error(`Unhandled ${suffix}`);
		return response;
	};
	expect((await (await render("status")).json()).status).toBe("SUCCEEDED");
	const pdf = await (await render("download")).text();
	expect(pdf.startsWith("%PDF")).toBe(true);
	expect(pdf).toContain("Printable line");
	expect((await request("/notepad/render/ri.notepad.main.notepad.missing", "PUT")).status).toBe(404);
});

test("image uploads and widget snapshots round-trip through snapshot rids", async () => {
	const rid = (
		await (
			await request("/notepad/createCompassNotepad", "PUT", {
				notepadName: "snapshot test",
			})
		).json()
	).createdNotepadRid;
	const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
	const uploaded = await (
		await request("/uploadMedia", "POST", {
			notepadRid: rid,
			snapshots: {
				"node-1": { dataUriPrefix: "data:image/png;base64", snapshotImage: image },
			},
		})
	).json();
	const snapshotRid = uploaded.snapshots["node-1"];
	expect(snapshotRid).toStartWith("ri.notepad.main.snapshot.");
	const loaded = await (await request(`/snapshot/${snapshotRid}`)).json();
	expect(loaded.snapshotContent).toEqual({
		dataUriPrefix: "data:image/png;base64",
		snapshotImage: image,
		isRedacted: false,
	});
	expect(loaded.notepadRid).toBe(rid);

	const created = await (
		await request("/snapshot", "PUT", {
			snapshots: {
				"node-2": {
					notepadRid: rid,
					sourceRid: "ri.contour.main.analysis.1",
					backingRids: [],
					snapshotContent: { dataUriPrefix: "data:image/png;base64", snapshotImage: image },
				},
			},
		})
	).json();
	const chartRid = created.snapshots["node-2"];
	expect((await (await request(`/snapshot/${chartRid}`)).json()).sourceRid).toBe(
		"ri.contour.main.analysis.1",
	);

	const copied = await (
		await request("/snapshot/copyWithNewParent", "POST", {
			snapshots: { "node-3": snapshotRid, "node-4": "ri.notepad.main.snapshot.missing" },
			notepadRid: "ri.notepad.main.notepad.other",
			backingRids: { [snapshotRid]: [] },
			snapshotsType: "MEDIA",
		})
	).json();
	expect(Object.keys(copied.snapshots)).toEqual(["node-3"]);
	expect(copied.snapshots["node-3"]).not.toBe(snapshotRid);
	const copy = await (await request(`/snapshot/${copied.snapshots["node-3"]}`)).json();
	expect(copy.notepadRid).toBe("ri.notepad.main.notepad.other");
	expect(copy.snapshotContent.snapshotImage).toBe(image);
	expect((await request("/snapshot/ri.notepad.main.snapshot.missing")).status).toBe(404);
});

test("collaborator presence and cursor selections are broadcast to peers", async () => {
	const rid = (
		await (
			await request("/notepad/createCompassNotepad", "PUT", {
				notepadName: "presence test",
				contents: contents("hello"),
			})
		).json()
	).createdNotepadRid;
	const first: string[] = [];
	const second: string[] = [];
	const alice = fakeSocket(rid, "alice", first);
	const bob = fakeSocket(rid, "bob", second);
	notepadWebsocket.open(alice);
	expect(lastOfType(first, "collaboratorsUpdated").collaboratorsUpdated).toEqual(
		{ collaborators: ["alice"], selections: {} },
	);
	notepadWebsocket.open(bob);
	expect(
		lastOfType(first, "collaboratorsUpdated").collaboratorsUpdated.collaborators,
	).toEqual(["alice", "bob"]);
	const selection = JSON.stringify({ anchor: { path: [0, 0] } });
	notepadWebsocket.message(
		bob,
		JSON.stringify({ type: "userSelectionUpdate", userSelectionUpdate: { selection } }),
	);
	const update = lastOfType(first, "collaboratorsUpdated").collaboratorsUpdated;
	expect(update.selections).toEqual({ bob: selection });
	expect(JSON.parse(update.selections.bob).anchor.path).toEqual([0, 0]);
	notepadWebsocket.close(bob);
	expect(lastOfType(first, "collaboratorsUpdated").collaboratorsUpdated).toEqual(
		{ collaborators: ["alice"], selections: {} },
	);
	await request(`/notepad/${rid}/notepad-version`, "PUT", {
		versionName: "v1",
		newContents: contents("hello"),
	});
	expect(lastOfType(first, "checkpointsUpdated")).toBeDefined();
	notepadWebsocket.close(alice);
});

test("state vector reconciliation sends missing updates and the server vector", async () => {
	const rid = (
		await (
			await request("/notepad/createCompassNotepad", "PUT", {
				notepadName: "reconcile test",
				contents: contents("one"),
			})
		).json()
	).createdNotepadRid;
	const messages: string[] = [];
	const socket = fakeSocket(rid, "carol", messages);
	notepadWebsocket.open(socket);
	const client = new Y.Doc();
	Y.applyUpdate(
		client,
		Buffer.from(
			JSON.parse(messages[0]).initialDocument.document.document,
			"base64",
		),
	);
	const send = (doc: Y.Doc) =>
		notepadWebsocket.message(
			socket,
			JSON.stringify({
				type: "latestClientDocumentStateVector",
				latestClientDocumentStateVector: {
					stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64"),
					documentHash2: documentHash2(doc),
					source: "client",
				},
			}),
		);
	const before = messages.length;
	send(client);
	expect(messages.length).toBe(before);

	const other = new Y.Doc();
	Y.applyUpdate(other, Y.encodeStateAsUpdate(client));
	const vector = Y.encodeStateVector(other);
	const root = other.get("content", Y.XmlText);
	other.transact(() => {
		root.delete(0, root.length);
		root.applyDelta(slateNodesToInsertDelta(JSON.parse(contents("two"))));
	});
	await request(`/notepad/${rid}/applyDocumentUpdates`, "POST", {
		updates: [Buffer.from(Y.encodeStateAsUpdate(other, vector)).toString("base64")],
		updateId: "from-other",
	});
	const stale = new Y.Doc();
	Y.applyUpdate(stale, Y.encodeStateAsUpdate(client));
	const localVector = Y.encodeStateVector(stale);
	stale.getMap("local").set("offline", true);
	const offline = Y.encodeStateAsUpdate(stale, localVector);
	const mark = messages.length;
	send(stale);
	const replies = messages.slice(mark).map((message) => JSON.parse(message));
	expect(replies.map((reply) => reply.type)).toEqual([
		"documentUpdates",
		"latestServerDocumentStateVector",
	]);
	for (const update of replies[0].documentUpdates.updates)
		Y.applyUpdate(stale, Buffer.from(update, "base64"));
	expect(
		JSON.stringify(yTextToSlateElement(stale.get("content", Y.XmlText)).children),
	).toBe(contents("two"));
	const serverVector = Buffer.from(
		replies[1].latestServerDocumentStateVector.stateVector,
		"base64",
	);
	const push = Y.encodeStateAsUpdate(stale, serverVector);
	expect(push.length).toBeGreaterThanOrEqual(offline.length);
	await request(`/notepad/${rid}/applyDocumentUpdates`, "POST", {
		updates: [Buffer.from(push).toString("base64")],
		updateId: "push",
	});
	const settled = messages.length;
	send(stale);
	expect(messages.length).toBe(settled);
	expect(replies[1].latestServerDocumentStateVector.documentHash2).toMatch(
		/^[0-9a-f]{32}$/,
	);
	notepadWebsocket.close(socket);
	client.destroy();
	other.destroy();
	stale.destroy();
});
