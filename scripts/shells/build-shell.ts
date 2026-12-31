import { resolve } from "node:path";

type Script = { casUrl: string; locale?: string };
type Manifests = {
  app: {
    entrypoint: string;
    version: string;
    scripts: Script[];
    styles: Script[];
    linkedScripts: unknown[];
    linkedStyles: unknown[];
  }[];
};
type Environment = {
  applicationRoutes?: Record<string, string>;
  enabledFeatureFlags?: string[];
  endpoints?: Record<string, string>;
};

const root = resolve(import.meta.dir, "../..");
const source = process.env.SHELLS_SOURCE ?? `${root}/har/shells-new`;
const templatePath = `${root}/server/shells/templates.html`;
const target = `${root}/server/shells`;

const apps: Record<string, [string, string]> = {
  "agent-manager": ["agent-manager", "Agent Manager"],
  "blacksmith-app": ["blacksmith-app", "Blacksmith"],
  fforms: ["fforms", "Forms"],
  "flow-capture": ["flow-capture", "Flow Capture"],
  "mcp-hub-app": ["mcp-hub-app", "MCP Hub"],
  "preview-app": ["preview-app", "Preview"],
  report: ["report", "Reports"],
  "symbols-management-app": ["symbols-management-app", "Symbols Management"],
  vector: ["vector", "Vector"],
  "workflow-edit": ["workflow-edit", "Workflow Builder"],
};

const unescapeHtml = (text: string) => {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[1] === "x" || body[1] === "X") return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
    return named[body] ?? entity;
  });
};

const asciiJson = (value: unknown) =>
  JSON.stringify(value).replace(/[\u0080-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

const meta = <T>(text: string, name: string): T => {
  const found = new RegExp(`name="${name}" content="([^"]*)"`).exec(text);
  if (!found) throw new Error(`missing meta ${name}`);
  return JSON.parse(unescapeHtml(found[1]));
};

const attr = (value: unknown) =>
  asciiJson(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const setMeta = (text: string, name: string, value: string) =>
  text.replace(new RegExp(`(name="${name}" content=")[^"]*(")`), (_match, open: string, close: string) => open + value + close);

const build = async (slug: string) => {
  const [route, title] = apps[slug];
  const sourceHtml = await Bun.file(`${source}/${slug}.html`).text();
  const manifests = meta<Manifests>(sourceHtml, "x-workspace-application-entry-manifests");
  const app = manifests.app[0];
  const shell = await Bun.file(templatePath).text();
  const scripts = app.scripts.filter((script) => !script.locale).map((script) => script.casUrl);
  const styles = app.styles.map((style) => style.casUrl);
  const entry = {
    assetSourceType: "PRODUCTION",
    scripts: app.scripts,
    styles: app.styles,
    linkedScripts: app.linkedScripts,
    linkedStyles: app.linkedStyles,
    version: app.version,
  };
  const icon = /<link rel="shortcut icon"[^>]*>/.exec(sourceHtml)?.[0] ?? "";
  const headScripts = scripts
    .map((url, index) => `${index === 0 ? "    " : ""}<script defer  data-assetsourcetype="&quot;PRODUCTION&quot;" type="text/javascript" src="${url}"></script>`)
    .join("\n");
  const headStyles = styles.map((url, index) => `${index === 0 ? "    " : ""}<link  href="${url}" rel="stylesheet">`).join("\n");
  const preload =
    scripts.map((url) => `<link href="${url}" rel="preload" as="script"/>`).join("") +
    styles.map((url) => `<link href="${url}" rel="preload" as="style"/>`).join("");
  const headEnd = shell.indexOf("<body");
  let head = shell.slice(0, headEnd);
  const body = shell.slice(headEnd);
  head = head.replace(/<base [^>]*>/, () => `<base href="/workspace/${route}/">`);
  head = head.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`);
  head = head.replace(/<link rel="shortcut icon"[^>]*>/, () => icon);
  const first = head.indexOf("<script defer");
  const lastScript = head.lastIndexOf("</script>") + "</script>".length;
  head = head.slice(0, first) + headScripts.trimStart() + head.slice(lastScript);
  head = head.replace(/\n\s*<link {2}href="[^"]*" rel="stylesheet">/g, "");
  const marker = head.indexOf('<meta name="x-workspace-has-platform-access"');
  head = `${head.slice(0, marker).replace(/ +$/, "")}${headStyles}\n\n    ${head.slice(marker)}`;
  head = setMeta(head, "x-workspace-entry-manifests", attr([entry]));
  head = setMeta(head, "x-workspace-current-application-name", app.entrypoint);
  head = setMeta(head, "x-workspace-application-entry-manifests", attr(manifests));
  const environment = meta<Environment>(head, "x-workspace-page-environment-data");
  environment.applicationRoutes = environment.applicationRoutes ?? {};
  environment.applicationRoutes[route] = `/workspace/${route}`;
  if (slug === "mcp-hub-app") {
    environment.enabledFeatureFlags = environment.enabledFeatureFlags ?? [];
    for (const flag of [
      "8a454ed9-c978-4f4a-b106-1018b91c6df2",
      "d4053cf0-7331-4915-98b1-92c2861cf5c8",
      "77e5b49b-7094-41cf-9a25-88cf43433b3f",
      "233b5b1a-7873-4e68-852e-7ae6545377e1",
    ]) {
      if (!environment.enabledFeatureFlags.includes(flag)) environment.enabledFeatureFlags.push(flag);
    }
    environment.endpoints = environment.endpoints ?? {};
    environment.endpoints.stemmaGit = "https://localhost/stemma/git";
  }
  head = setMeta(head, "x-workspace-page-environment-data", attr(environment));
  head = head.replace(/(?:<link href="[^"]*" rel="preload" as="(?:script|style)"\/>)+/, () => preload);
  await Bun.write(`${target}/${route}.html`, head + body);
};

const slugs = process.argv.slice(2);
for (const slug of slugs.length ? slugs : Object.keys(apps)) await build(slug);
