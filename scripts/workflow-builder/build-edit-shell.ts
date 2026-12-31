type Script = { casUrl: string; [key: string]: unknown };
type Manifests = { app: { scripts: Script[]; styles: Script[] }[] };
type Environment = { applicationRoutes: Record<string, string> };

const [src, lineage, out] = process.argv.slice(2, 5);

const unescapeHtml = (text: string) => {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[1] === "x" || body[1] === "X") return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
    return named[body] ?? entity;
  });
};

const asciiJson = (value: unknown) =>
  JSON.stringify(value).replace(/[\u0080-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
const esc = (value: unknown) => asciiJson(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;");

const source = (await Bun.file(src).text()).replace(/^<!--[\s\S]*?-->\s*/, "");
const lineageText = await Bun.file(lineage).text();

const manifestMeta = /name="x-workspace-application-entry-manifests" content="([^"]*)"/.exec(source);
if (!manifestMeta) throw new Error("missing application entry manifests");
const app: Manifests["app"][number] = (JSON.parse(unescapeHtml(manifestMeta[1])) as Manifests).app[0];
const shaOf = (script: Script) => /frontend\/(\w{64})/.exec(script.casUrl)?.[1];
const preloaded = [...source.matchAll(/<link href="[^"]*frontend\/(\w{64})\.js" rel="preload" as="script"\/>/g)].map((match) => match[1]);
const bySha = new Map<string | undefined, Script>(app.scripts.map((script) => [shaOf(script), script]));
const entryScripts = preloaded.filter((sha) => bySha.has(sha)).map((sha) => bySha.get(sha) as Script);
const entryStyles = app.styles;
const entry = [
  {
    assetSourceType: "PRODUCTION",
    scripts: entryScripts,
    styles: entryStyles,
    linkedScripts: [],
    linkedStyles: [],
    version: "3.0.0",
  },
];

const scriptTags = entryScripts
  .map(
    (script) =>
      `    <script defer  data-assetsourcetype="&quot;PRODUCTION&quot;" type="text/javascript" src="${script.casUrl}"></script>\n`,
  )
  .join("");
const styleTags = entryStyles.map((style) => `    <link  href="${style.casUrl}" rel="stylesheet">\n`).join("");
const userConfiguration = /<meta name="x-workspace-user-configuration"[^>]*\/>/.exec(lineageText);
if (!userConfiguration) throw new Error("missing user configuration meta");
const extraMeta = `<meta name="x-workspace-has-platform-access" content="true" />
<meta name="x-workspace-entry-manifests" content="${esc(entry)}" />
${userConfiguration[0]}
`;

const headEnd = source.indexOf("</head>");
const bodyStart = source.indexOf("<body>");
let head = source.slice(0, headEnd);
head = head.replaceAll('<base href="/workspace">', '<base href="/workspace/workflow-edit/">');
head = head.replace(/<title>[^<]*<\/title>/g, "<title>Workflow Builder</title>");
head = head.replace('<meta name="x-workspace-page-environment-data"', () => `${extraMeta}<meta name="x-workspace-page-environment-data"`);
head = head.replace('<link rel="shortcut icon"', () => `${scriptTags}${styleTags}<link rel="shortcut icon"`);
head = head.replace(/[a-z0-9-]+\.[a-z0-9-]+\.palantirfoundry\.com/g, "foundry.example.com");
head = head.replace(/(name="x-workspace-page-environment-data" content=")([^"]*)(")/, (_match, open: string, content: string, close: string) => {
  const config = JSON.parse(unescapeHtml(content)) as Environment;
  config.applicationRoutes["workflow-builder-write-mode"] = "/workspace/workflow-edit";
  return open + esc(config) + close;
});
const lineageBody = lineageText.slice(lineageText.indexOf("<body>"));
await Bun.write(out, head + source.slice(headEnd, bodyStart) + lineageBody);
