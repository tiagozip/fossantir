import { join, normalize } from "node:path";
import { handleDocumentation } from "../lib/aip-assist-documentation";
import { Glob } from "bun";
import { queryReleaseNotes, releaseNoteMedia } from "../lib/release-notes";
import { json, type Service } from "../router";
import rosettaContent from "./rosetta-content";
import { handleRosettaMetadata } from "../lib/rosetta-metadata";

const PREFIX = "/documentation/api";
const DOCS = join(import.meta.dir, "..", "..", "docs");

const titleOf = (text: string, path: string) =>
  text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? path.split("/").pop()?.replace(/\.md$/, "") ?? path;

const listDocs = async () => {
  const pages = [];
  for await (const path of new Glob("**/*.md").scan(DOCS)) {
    const text = await Bun.file(join(DOCS, path)).text();
    pages.push({ path, title: titleOf(text, path), section: path.includes("/") ? path.split("/")[0] : "" });
  }
  return pages.sort((a, b) => a.section.localeCompare(b.section) || a.path.localeCompare(b.path));
};

const readDoc = async (raw: string) => {
  const path = normalize(raw || "README.md").replace(/^\/+/, "");
  if (path.startsWith("..") || !path.endsWith(".md")) return undefined;
  const f = Bun.file(join(DOCS, path));
  if (!(await f.exists())) return undefined;
  const text = await f.text();
  return { path, title: titleOf(text, path), html: Bun.markdown.html(text) };
};

const notFound = (
  errorName: string,
  parameters: Record<string, unknown> = {},
) =>
  json(
    {
      errorName,
      errorCode: "NOT_FOUND",
      errorInstanceId: crypto.randomUUID(),
      parameters,
    },
    { status: 404 },
  );

const svc: Service = {
  name: "documentation",
  prefix: PREFIX,
  handle: async (req) => {
    const { path, method } = req;
    const rest = path.slice(PREFIX.length);

    if (rest === "/fossantir/docs" && method === "GET") return json(await listDocs());

    if (rest === "/fossantir/docs/page" && method === "GET") {
      const requested = req.url.searchParams.get("path") ?? "";
      const page = await readDoc(requested);
      return page ? json(page) : notFound("Documentation:PageNotFound", { path: requested });
    }

    if (
      rest === "/v2/release-notes/pagination" ||
      rest === "/v2/release-notes/paginationV2"
    ) {
      if (method === "POST") {
        const body = await req.body();
        return json(await queryReleaseNotes(body));
      }
    }

    if (rest === "/v2/release-notes/date" && method === "POST") {
      return json(await queryReleaseNotes(await req.body()));
    }

    if (rest === "/v2/release-notes/media" && method === "POST") {
      const input = await req.body();
      const bytes = await releaseNoteMedia(String(input.filename ?? input.mediaFilename ?? ""));
      return bytes ? new Response(bytes, { headers: { "content-type": "application/octet-stream" } }) : notFound("Documentation:ReleaseNoteMediaNotFound");
    }

    if (
      rest === "/v2/release-notes/media" ||
      rest === "/media/v2" ||
      rest.startsWith("/v2/release-notes/media/") ||
      rest.startsWith("/media/v2/")
    ) {
      return notFound("Documentation:ReleaseNoteMediaNotFound");
    }

    const content = await rosettaContent.handle(req);
    if (content) return content;

    if (rest.startsWith("/documentation/")) return handleDocumentation(req, rest);

    return handleRosettaMetadata(rest, method, req.body);
  },
};

export default svc;
