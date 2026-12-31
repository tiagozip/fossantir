import { expect, test } from "bun:test";
import svc from "../services/documentation";

const dispatch = async (method: string, path: string, body?: any) => {
  return svc.handle({
    req: {} as Request,
    url: new URL(`http://localhost${path}`),
    path: path.split("?")[0],
    method,
    body: async () => body,
  });
};

test("documentation service handles pagination with seed", async () => {
  const res1 = await dispatch("POST", "/documentation/api/v2/release-notes/pagination", { offset: 0 });
  expect(res1).toBeDefined();
  expect(res1?.status).toBe(200);
  const data1 = await res1?.json();
  expect(data1.releaseNotes.length).toBeGreaterThan(0);

  const res2 = await dispatch("POST", "/documentation/api/v2/release-notes/pagination", { offset: 30 });
  const data2 = await res2?.json();
  expect(data2.releaseNotes.length).toBe(0);
});

test("documentation service handles metadata fallbacks", async () => {
  const res = await dispatch("GET", "/documentation/api/metadata/product-ids");
  expect(res).toBeDefined();
  const data = await res?.json();
  expect(data).toEqual([]);
});

test("documentation service lists and renders the local docs", async () => {
  const list = await (await dispatch("GET", "/documentation/api/fossantir/docs"))?.json();
  expect(list.some((p: { path: string }) => p.path === "guides/recon.md")).toBe(true);
  const page = await (await dispatch("GET", "/documentation/api/fossantir/docs/page?path=guides/recon.md"))?.json();
  expect(page.html).toContain("<h1>");
  const index = await (await dispatch("GET", "/documentation/api/fossantir/docs/page"))?.json();
  expect(index.path).toBe("README.md");
  const outside = await dispatch("GET", "/documentation/api/fossantir/docs/page?path=../AGENTS.md");
  expect(outside?.status).toBe(404);
  const nonMarkdown = await dispatch("GET", "/documentation/api/fossantir/docs/page?path=reference/endpoints.json");
  expect(nonMarkdown?.status).toBe(404);
});
