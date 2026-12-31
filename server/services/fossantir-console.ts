import { type Ctx, json, type Service } from "../router";

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>fossantir console</title>
<style>
:root{color-scheme:dark;--color-background:#11161c;--color-panel:#19212a;--color-border:#35414f;--color-text:#eef2f6;--color-muted:#afbdcc;--color-accent:#9cc9ff;font:15px/1.6 system-ui,sans-serif;background:var(--color-background);color:var(--color-text);-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}body{margin:0}a{color:var(--color-accent);text-underline-offset:4px}header,main{max-width:1200px;margin:auto;padding:24px}header{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--color-border);gap:24px}nav{display:flex;gap:20px;flex-wrap:wrap}h1{font-size:24px;margin:0}h2{font-size:20px;margin:0 0 16px}h3{margin:0;font-size:17px}h1,h2,h3{text-wrap:balance}p{color:var(--color-muted);text-wrap:pretty}main{display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,2fr);gap:32px}section{min-width:0}article{padding:16px 0;border-bottom:1px solid var(--color-border);overflow-wrap:anywhere}article p{margin:8px 0}.workspace{display:grid;gap:32px;align-content:start}form{display:grid;gap:12px}input,textarea,button{font:inherit;border:1px solid var(--color-border);border-radius:6px;padding:10px 12px;background:var(--color-panel);color:var(--color-text);min-height:44px;min-width:0}textarea{width:100%;resize:vertical;font-family:ui-monospace,monospace}button{cursor:pointer;width:fit-content}button:disabled{opacity:.6;cursor:wait}label{display:grid;gap:6px}input[type=file]{width:100%}:focus-visible{outline:2px solid var(--color-accent);outline-offset:3px}.skip{position:absolute;left:16px;top:-100px}.skip:focus{top:12px;background:var(--color-background);padding:12px}.scroll{overflow:auto;max-height:480px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--color-border);white-space:pre-wrap;overflow-wrap:anywhere;max-width:400px}th{color:var(--color-muted);font-weight:500}caption{text-align:left;color:var(--color-muted);padding:12px}#catalog-status,#upload-status,#query-status{margin:0;min-height:24px}details{margin-top:8px}summary{cursor:pointer;padding:6px 0}small{color:var(--color-muted)}.actions{display:flex;gap:16px;flex-wrap:wrap;margin-top:12px}@media(hover:hover){button:hover{border-color:var(--color-accent)}}@media(prefers-reduced-motion:no-preference){button{transition:scale 140ms cubic-bezier(.23,1,.32,1)}button:active{scale:.98}}@media(max-width:760px){main{grid-template-columns:1fr}header{align-items:flex-start;flex-direction:column}header,main{padding:20px}}
</style></head><body><a class="skip" href="#main">skip to content</a><header><h1>fossantir console</h1><nav aria-label="main"><a href="/workspace/compass">open Compass</a><a href="/fossantir/metrics">view metrics</a></nav></header><main id="main"><section aria-labelledby="datasets-title"><h2 id="datasets-title">datasets</h2><button id="refresh" type="button">refresh datasets</button><p id="catalog-status" role="status"></p><div id="catalog"></div></section><div class="workspace"><section aria-labelledby="query-title"><h2 id="query-title">query your data</h2><form id="query-form"><label for="query">SQL query<textarea id="query" rows="5" required spellcheck="false">SELECT * FROM flights LIMIT 100</textarea></label><button type="submit">run query</button></form><p id="query-status" role="status"></p><div id="results" class="scroll" tabindex="0" aria-label="query results"></div></section><section aria-labelledby="upload-title"><h2 id="upload-title">upload a CSV</h2><p>create a dataset from a CSV with a header row. uploaded data stays in memory until the server restarts.</p><form id="upload-form"><label for="name">dataset name<input id="name" required maxlength="120" autocomplete="off"></label><label for="file">CSV file<input id="file" type="file" accept=".csv,text/csv" required></label><button type="submit">upload dataset</button></form><p id="upload-status" role="status"></p></section></div></main>
<script type="module">
const request = async (path, options) => {
 const response = await fetch(path, options);
 const data = await response.json();
 if (!response.ok) throw new Error(data.error || 'request failed with status ' + response.status);
 return data;
};
const element = (tag, text) => { const node = document.createElement(tag); node.textContent = text; return node; };
const refresh = async () => {
 const status = document.querySelector('#catalog-status');
 const button = document.querySelector('#refresh');
 button.disabled = true;
 status.textContent = 'loading datasets…';
 try {
  const data = await request('/fossantir/api/ai/catalog');
  const catalog = document.querySelector('#catalog');
  catalog.replaceChildren();
  for (const dataset of data.datasets) {
   const item = element('article', '');
   item.append(element('h3', dataset.name));
   if (dataset.description) item.append(element('p', dataset.description));
   const details = element('details', '');
   details.append(element('summary', dataset.schema.length + ' columns'));
   const list = element('ul', '');
   for (const field of dataset.schema) list.append(element('li', field.name + ' · ' + field.type.toLowerCase() + (field.nullable ? ' · nullable' : '')));
   details.append(list);
   item.append(details);
   const actions = element('div', ''); actions.className = 'actions';
   const preview = element('button', 'query dataset'); preview.type = 'button';
   preview.addEventListener('click', () => { document.querySelector('#query').value = 'SELECT * FROM "' + dataset.table.replaceAll('"', '""') + '" LIMIT 100'; document.querySelector('#query').focus(); });
   actions.append(preview);
   for (const format of ['csv', 'json']) { const link = element('a', 'download ' + format); link.href = '/fossantir/api/export/' + encodeURIComponent(dataset.rid) + '?format=' + format; actions.append(link); }
   item.append(actions); catalog.append(item);
  }
  status.textContent = data.datasets.length ? data.datasets.length + ' datasets' : 'no datasets yet. upload a CSV to get started.';
 } catch (error) { status.textContent = error.message; }
 finally { button.disabled = false; }
};
document.querySelector('#refresh').addEventListener('click', refresh);
document.querySelector('#query-form').addEventListener('submit', async (event) => {
 event.preventDefault();
 const button = event.currentTarget.querySelector('button'); const status = document.querySelector('#query-status');
 button.disabled = true; status.textContent = 'running query…'; document.querySelector('#results').replaceChildren();
 try {
  const data = await request('/fossantir/api/ai/sql', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query:document.querySelector('#query').value})});
  const table = element('table', ''); table.append(element('caption', 'query results'));
  const head = document.createElement('thead'); const header = document.createElement('tr');
  for (const column of data.columns) {const th = element('th', column); th.scope = 'col'; header.append(th);}
  head.append(header); table.append(head); const body = document.createElement('tbody');
  for (const row of data.rows) { const tr = document.createElement('tr'); for (const column of data.columns) tr.append(element('td', row[column] === null ? 'null' : String(row[column] ?? ''))); body.append(tr); }
  table.append(body); document.querySelector('#results').replaceChildren(table);
  status.textContent = data.rowCount + ' rows' + (data.truncated ? '. results limited to the first 1000 rows.' : '.');
 } catch(error) { status.textContent = error.message; }
 finally { button.disabled = false; }
});
let pendingUpload;
document.querySelector('#upload-form').addEventListener('submit', async (event) => {
 event.preventDefault(); const button = event.currentTarget.querySelector('button'); const status = document.querySelector('#upload-status');
 button.disabled = true; status.textContent = 'uploading dataset…';
 try {
  const file = document.querySelector('#file').files[0]; const name = document.querySelector('#name').value.trim();
  if (!name) throw new Error('enter a dataset name');
  if (!file || !file.size) throw new Error('choose a nonempty CSV file');
  if (file.size > 20 * 1024 * 1024) throw new Error('choose a CSV smaller than 20 MB');
  const csv = await file.text();
  if (!pendingUpload || pendingUpload.name !== name || pendingUpload.file !== file) {
   const dataset = await request('/fossantir/api/data/datasets', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name})});
   pendingUpload = {name, file, rid:dataset.rid};
  }
  const result = await request('/fossantir/api/data/datasets/' + encodeURIComponent(pendingUpload.rid) + '/rows', {method:'POST',headers:{'content-type':'text/csv'},body:csv});
  pendingUpload = undefined; status.textContent = 'uploaded ' + result.rowCount + ' rows to ' + name + '.';
  document.querySelector('#upload-form').reset(); await refresh();
 } catch(error) { status.textContent = error.message + (pendingUpload ? '. the dataset exists; retry to upload its rows.' : ''); }
 finally { button.disabled = false; }
});
refresh();
</script></body></html>`;

export default {
	name: "fossantir-console",
	prefix: "/fossantir/console",
	handle({ path, method }: Ctx) {
		if (path !== this.prefix && path !== `${this.prefix}/`)
			return json({ error: "not found" }, { status: 404 });
		if (method !== "GET")
			return json(
				{ error: "method not allowed" },
				{ status: 405, headers: { Allow: "GET" } },
			);
		return new Response(html, {
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				"x-content-type-options": "nosniff",
			},
		});
	},
} satisfies Service;
