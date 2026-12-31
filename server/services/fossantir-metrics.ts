import { currentUser } from "../lib/current-user";
import {
	branches,
	files,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";

export const metricsApi = {
	name: "fossantir-metrics-api",
	prefix: "/fossantir/api/metrics",
	handle({ method, path }: Ctx) {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		if (path !== this.prefix && path !== `${this.prefix}/`)
			return json({ error: "not found" }, { status: 404 });
		if (method !== "GET")
			return json(
				{ error: "method not allowed" },
				{ status: 405, headers: { Allow: "GET" } },
			);
		return json(
			{
				datasets: resources.filter((resource) => resource.type === "dataset")
					.length,
				resources: resources.length,
				branches: branches.length,
				transactions: transactions.length,
				files: files.length,
				schemas: schemas.length,
				fileBytes: files.reduce(
					(total, file) => total + Buffer.byteLength(file.content),
					0,
				),
				uptimeSeconds: Math.floor(process.uptime()),
			},
			{ headers: { "cache-control": "no-store" } },
		);
	},
} satisfies Service;

export default {
	name: "fossantir-metrics",
	prefix: "/fossantir/metrics",
	handle({ method, path }: Ctx) {
		if (!currentUser().isAdmin)
			return new Response("only admins can open this app", {
				status: 403,
				headers: { "content-type": "text/plain; charset=utf-8" },
			});
		if (path !== this.prefix && path !== `${this.prefix}/`)
			return json({ error: "not found" }, { status: 404 });
		if (method !== "GET")
			return json(
				{ error: "method not allowed" },
				{ status: 405, headers: { Allow: "GET" } },
			);
		return new Response(
			`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>fossantir metrics</title><style>
:root{color-scheme:dark;--color-background:#11161c;--color-text:#eef2f6;--color-muted:#afbdcc;--color-border:#35414f;--color-accent:#9cc9ff;background:var(--color-background);color:var(--color-text);font:16px/1.6 system-ui,sans-serif;-webkit-font-smoothing:antialiased}*{box-sizing:border-box}body{max-width:800px;margin:auto;padding:32px 20px}h1{font-size:28px;text-wrap:balance}a{color:var(--color-accent);text-underline-offset:4px}p{color:var(--color-muted)}button{font:inherit;background:var(--color-background);color:var(--color-text);border:1px solid var(--color-border);border-radius:6px;padding:10px 16px;min-height:44px;cursor:pointer}button:disabled{opacity:.6}dl{display:grid;grid-template-columns:1fr 1fr;margin-top:24px}dt,dd{margin:0;padding:12px 0;border-bottom:1px solid var(--color-border)}dd{text-align:right;font-variant-numeric:tabular-nums}dt{color:var(--color-muted)}:focus-visible{outline:2px solid var(--color-accent);outline-offset:3px}.skip{position:absolute;top:-100px}.skip:focus{top:0;background:var(--color-background)}@media(prefers-reduced-motion:no-preference){button{transition:scale 140ms cubic-bezier(.23,1,.32,1)}button:active{scale:.98}}
</style></head><body><a class="skip" href="#main">skip to content</a><a href="/fossantir/console">back to console</a><main id="main"><h1>runtime metrics</h1><p>current in-memory store counts. these reset when the server restarts.</p><button id="refresh" type="button">refresh metrics</button><p id="status" role="status"></p><dl id="metrics"></dl></main><script type="module">
const refresh = async () => {
 const button = document.querySelector('#refresh'); const status = document.querySelector('#status'); button.disabled = true; status.textContent = 'loading metrics…';
 try {
  const response = await fetch('/fossantir/api/metrics'); if (!response.ok) throw new Error('could not load metrics'); const data = await response.json();
  const list = document.querySelector('#metrics'); list.replaceChildren();
  for (const [key,label] of Object.entries({datasets:'datasets',resources:'resources',branches:'branches',transactions:'transactions',files:'files',schemas:'schemas',fileBytes:'stored file bytes',uptimeSeconds:'uptime in seconds'})) {
   const term = document.createElement('dt'); term.textContent = label; const value = document.createElement('dd'); value.textContent = data[key].toLocaleString(); list.append(term,value);
  }
  status.textContent = 'updated at ' + new Date().toLocaleTimeString();
 } catch(error) { status.textContent = error.message; } finally { button.disabled = false; }
};
document.querySelector('#refresh').addEventListener('click', refresh); refresh();
</script></body></html>`,
			{
				headers: {
					"content-type": "text/html; charset=utf-8",
					"cache-control": "no-store",
					"x-content-type-options": "nosniff",
				},
			},
		);
	},
} satisfies Service;
