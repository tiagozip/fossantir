import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { currentUser } from "../lib/current-user";
import {
	byRid,
	files,
	filesOf,
	principals,
	resources,
	schemas,
	transactions,
	txnsOf,
} from "../lib/store";
import { json, type Service, serviceCount } from "../router";

const root = join(import.meta.dir, "..", "..");
const servicesDir = import.meta.dir;
const bootedAt = Date.now();

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>fossantir admin</title>
<style>
:root {
  --color-bg: #0f1115;
  --color-surface: #161a20;
  --color-border: #262c35;
  --color-text: #e6e9ee;
  --color-text-secondary: #9aa4b2;
  --color-accent: #4c9aff;
  --color-ok: #3fb97f;
  --color-bad: #e5666d;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--color-bg);
  color: var(--color-text);
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
main { max-width: 1080px; margin: 0 auto; padding: 32px 16px 64px; }
header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 24px; flex-wrap: wrap; }
h1 { font-size: 20px; font-weight: 600; margin: 0; }
h2 { font-size: 15px; font-weight: 600; margin: 0 0 12px; scroll-margin-top: 16px; }
.status { color: var(--color-text-secondary); font-size: 13px; font-variant-numeric: tabular-nums; }
.status::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 4px; background: var(--color-ok); margin-right: 8px; }
.status[data-state="error"]::before { background: var(--color-bad); }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 32px; }
.card { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 10px; padding: 16px; }
.card .label { color: var(--color-text-secondary); font-size: 13px; }
.card .value { font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: 4px; }
section { margin-bottom: 32px; }
.table-wrap { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 10px; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { text-align: left; padding: 10px 16px; border-bottom: 1px solid var(--color-border); white-space: nowrap; }
th { color: var(--color-text-secondary); font-weight: 500; font-size: 13px; }
tr:last-child td { border-bottom: 0; }
td.wrap { white-space: normal; overflow-wrap: anywhere; }
td.num, th.num { text-align: right; }
.tag { display: inline-block; padding: 1px 8px; border-radius: 6px; border: 1px solid var(--color-border); color: var(--color-text-secondary); font-size: 12px; }
.tag.ok { color: var(--color-ok); border-color: var(--color-ok); }
.tag.bad { color: var(--color-bad); border-color: var(--color-bad); }
.empty { padding: 16px; color: var(--color-text-secondary); }
@media (max-width: 560px) { th, td { padding: 8px 12px; } }
</style>
</head>
<body>
<main>
  <header>
    <h1>fossantir admin</h1>
    <div class="status" id="status" role="status">loading</div>
  </header>
  <div class="cards" id="cards"></div>
  <section id="datasets"><h2>Datasets</h2><div class="table-wrap" id="datasets-table"></div></section>
  <section id="users"><h2>Users and groups</h2><div class="table-wrap" id="users-table"></div></section>
  <section id="services"><h2>Services</h2><div class="table-wrap" id="services-table"></div></section>
</main>
<script>
const base = "/fossantir/admin/api";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtBytes = (n) => (n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(1) + " MB");
const fmtUptime = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? h + "h " + m + "m" : m ? m + "m " + (s % 60) + "s" : s + "s";
};
const table = (cols, rows) => {
  if (!rows.length) return '<div class="empty">nothing here yet.</div>';
  const head = cols.map((c) => '<th class="' + (c.num ? "num" : "") + '">' + esc(c.label) + "</th>").join("");
  const body = rows.map((r) => "<tr>" + cols.map((c) => '<td class="' + (c.num ? "num " : "") + (c.wrap ? "wrap" : "") + '">' + c.cell(r) + "</td>").join("") + "</tr>").join("");
  return "<table><thead><tr>" + head + "</tr></thead><tbody>" + body + "</tbody></table>";
};
const get = (p) => fetch(base + p, { cache: "no-store" }).then((r) => {
  if (!r.ok) throw new Error(r.status);
  return r.json();
});
const refresh = async () => {
  const status = document.getElementById("status");
  try {
    const [overview, datasets, users, services] = await Promise.all([get("/overview"), get("/datasets"), get("/users"), get("/services")]);
    const cards = [
      ["Datasets", overview.datasets],
      ["Resources", overview.resources],
      ["Users", overview.users],
      ["Services loaded", overview.servicesLoaded],
      ["Frontend bundles", overview.bundles],
      ["Uptime", fmtUptime(overview.uptimeSeconds)],
    ];
    document.getElementById("cards").innerHTML = cards.map(([l, v]) => '<div class="card"><div class="label">' + esc(l) + '</div><div class="value">' + esc(v) + "</div></div>").join("");
    document.getElementById("datasets-table").innerHTML = table(
      [
        { label: "Name", cell: (r) => esc(r.name) },
        { label: "Rid", wrap: true, cell: (r) => esc(r.rid) },
        { label: "Branches", num: true, cell: (r) => r.branches },
        { label: "Transactions", num: true, cell: (r) => r.transactions },
        { label: "Files", num: true, cell: (r) => r.files },
        { label: "Size", num: true, cell: (r) => fmtBytes(r.sizeBytes) },
        { label: "Columns", num: true, cell: (r) => r.columns },
        { label: "Updated", cell: (r) => esc(new Date(r.updatedAt).toLocaleString()) },
      ],
      datasets,
    );
    document.getElementById("users-table").innerHTML = table(
      [
        { label: "Username", cell: (r) => esc(r.username) },
        { label: "Display name", cell: (r) => esc(r.displayName) },
        { label: "Email", cell: (r) => esc(r.email || "none") },
        { label: "Type", cell: (r) => '<span class="tag">' + esc(r.type) + "</span>" },
        { label: "Id", wrap: true, cell: (r) => esc(r.id) },
      ],
      users,
    );
    document.getElementById("services-table").innerHTML = table(
      [
        { label: "Name", cell: (r) => esc(r.name) },
        { label: "Prefix", cell: (r) => esc(r.prefix || "none") },
        { label: "Status", cell: (r) => '<span class="tag ' + (r.loaded ? "ok" : "bad") + '">' + (r.loaded ? "loaded" : "skipped") + "</span>" },
      ],
      services,
    );
    status.dataset.state = "ok";
    status.textContent = "updated " + new Date().toLocaleTimeString() + ", refreshes every 5 seconds";
  } catch (e) {
    status.dataset.state = "error";
    status.textContent = "cannot reach the server, retrying";
  }
};
refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>`;

const listServices = async () => {
	const names = readdirSync(servicesDir).filter(
		(f) => f.endsWith(".ts") && !f.startsWith("_") && !f.endsWith(".test.ts"),
	);
	return Promise.all(
		names.map(async (f) => {
			const mod = await import(join(servicesDir, f)).catch(() => undefined);
			const svc = mod?.default;
			const loaded = Boolean(svc?.prefix && typeof svc.handle === "function");
			return {
				name: f.replace(/\.ts$/, ""),
				prefix: loaded ? svc.prefix : null,
				loaded,
			};
		}),
	);
};

const datasets = () =>
	resources
		.filter((r) => r.type === "dataset")
		.map((r) => {
			const fs = filesOf(r.rid);
			return {
				rid: r.rid,
				name: r.name,
				parent: byRid(r.parent ?? "")?.name ?? null,
				branches: new Set(
					transactions
						.filter((t) => t.datasetRid === r.rid)
						.map((t) => t.branchId),
				).size,
				transactions: txnsOf(r.rid).length,
				files: fs.length,
				sizeBytes: fs.reduce((n, f) => n + f.sizeBytes, 0),
				columns:
					schemas.find((s) => s.datasetRid === r.rid)?.fields.length ?? 0,
				createdAt: r.createdAt,
				updatedAt: r.updatedAt,
			};
		});

const bundleCount = () => {
	const dir = join(root, "bundles", "frontend");
	if (!existsSync(dir)) return 0;
	return readdirSync(dir).length;
};

const svc: Service = {
	name: "admin",
	prefix: "/fossantir/admin",
	handle: async ({ path, method }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		if (method !== "GET")
			return new Response("Method Not Allowed", { status: 405 });
		const rest = path.slice("/fossantir/admin".length).replace(/\/$/, "");

		if (rest === "")
			return new Response(html, {
				headers: {
					"content-type": "text/html; charset=utf-8",
					"cache-control": "no-store",
				},
			});

		if (rest === "/api/overview")
			return json({
				datasets: resources.filter((r) => r.type === "dataset").length,
				resources: resources.length,
				users: principals.filter((p) => p.type === "user").length,
				principals: principals.length,
				files: files.length,
				servicesLoaded: serviceCount(),
				bundles: bundleCount(),
				uptimeSeconds: Math.floor((Date.now() - bootedAt) / 1000),
			});

		if (rest === "/api/datasets") return json(datasets());
		if (rest === "/api/users") return json(principals);
		if (rest === "/api/services") return json(await listServices());

		return undefined;
	},
};

export default svc;
