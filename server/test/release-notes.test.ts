import { expect, test } from "bun:test";
import { saveReleaseNoteMedia } from "../lib/release-notes";
import documentation from "../services/documentation";

const post = async (path: string, input: object) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method: "POST" });
	const res = await documentation.handle({ req, url, path, method: "POST", body: async () => input });
	if (!res) throw new Error(`Unhandled ${path}`);
	return res;
};

test("release notes filter captures before paging and support date selection", async () => {
	const path = "/documentation/api/v2/release-notes/paginationV2";
	const filter = { supportedApplicationIds: ["vertex"], pageSize: 1 };
	const first = await (await post(path, filter)).json();
	const second = await (await post(path, { ...filter, offset: first.nextOffset })).json();
	expect(first.nextOffset).toBe(1);
	expect(first.releaseNotes[0].applicationId).toBe("vertex");
	expect(second.releaseNotes[0].id).not.toBe(first.releaseNotes[0].id);
	const datePath = "/documentation/api/v2/release-notes/date";
	const dated = await (await post(datePath, { date: "2026-11-10" })).json();
	expect(dated.releaseNotes.map((note: { id: string }) => note.id)).toContain(first.releaseNotes[0].id);
	expect((await (await post(datePath, { date: "2025-01-01" })).json()).releaseNotes).toEqual([]);
});

test("release note media returns registered bytes, not a fallback", async () => {
	const filename = `${crypto.randomUUID()}.png`;
	const path = "/documentation/api/v2/release-notes/media";
	const bytes = [137, 80, 78, 71];
	expect((await post(path, { filename })).status).toBe(404);
	await saveReleaseNoteMedia(filename, new Uint8Array(bytes));
	const res = await post(path, { filename });
	expect(res.status).toBe(200);
	expect(res.headers.get("content-type")).toBe("application/octet-stream");
	expect([...new Uint8Array(await res.arrayBuffer())]).toEqual(bytes);
});
