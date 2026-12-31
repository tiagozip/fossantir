import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

test("assignee search distinguishes HTTP failure and retries the same query", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-assignee-error-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/gaia-track-actions.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {createRoot} from "react-dom/client";import {TrackTaskDialog} from ${JSON.stringify(component)};createRoot(document.getElementById("root")).render(<TrackTaskDialog track={{key:"van/1",name:"Van 1",type:"Van",source:"Fleet",properties:[]}} onClose={()=>{}} onAssigned={()=>{}}/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const css = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<head><meta charset="utf-8"></head><body class="bp6-dark"><style>${css}</style><div id="root"></div><script src="/preview.js"></script></body>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		const queries: string[] = [];
		await page.route("**/gotham/api/users?*", async (route) => {
			const query = new URL(route.request().url()).searchParams.get("q") ?? "";
			queries.push(query);
			if (query === "Alex" || (query === "Alex Rivera" && queries.filter((q) => q === "Alex Rivera").length === 1)) return route.fulfill({ status: 503 });
			return route.fulfill({ json: { data: query === "Alex Rivera" ? [{ id: "alex", username: "alex", displayName: "Alex Rivera", email: "alex@example.com", initials: "AR" }] : [] } });
		});
		await page.goto("http://localhost/preview");
		const input = page.getByLabel("Assignee");
		await input.fill("Alex");
		await page.getByText("Could not load people. Try again", { exact: true }).waitFor({ timeout: 5000 }).catch(async () => { throw new Error(JSON.stringify({ queries, body: await page.locator("body").innerText(), input: await input.inputValue() })); });
		expect(await page.getByText("No matching people", { exact: true }).count()).toBe(0);
		await input.focus();
		expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		await input.press("Space");
		expect(await input.inputValue()).toBe("Alex ");
		const failedResponse = page.waitForResponse((response) => new URL(response.url()).searchParams.get("q") === "Alex Rivera" && response.status() === 503);
		await page.keyboard.type("Rivera");
		expect(await input.inputValue()).toBe("Alex Rivera");
		await failedResponse;
		await page.getByText("Could not load people. Try again", { exact: true }).waitFor({ timeout: 5000 });
		await page.keyboard.press("Enter");
		await page.getByRole("option", { name: /Alex Rivera/ }).waitFor({ timeout: 5000 }).catch(async () => { throw new Error(JSON.stringify({ queries, input: await input.inputValue(), body: await page.locator("body").innerText(), focus: await page.evaluate(() => document.activeElement?.outerHTML) })); });
		expect(await input.inputValue()).toBe("Alex Rivera");
		expect(queries.filter((q) => q === "Alex Rivera")).toHaveLength(2);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);

test("partial group results allow Enter selection when people search fails", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "track-users-partial-"));
	const browser = await chromium.launch();
	try {
		const component = resolve(import.meta.dir, "../../web/gotham/ui.tsx");
		await Bun.write(join(scratch, "preview.tsx"), `import {useState} from "react";import {createRoot} from "react-dom/client";import {UsersInput} from ${JSON.stringify(component)};const App=()=>{const [ids,setIds]=useState([]);return <div><UsersInput value={ids} onChange={setIds}/><output>{ids.join(",")}</output></div>};createRoot(document.getElementById("root")).render(<App/>);`);
		symlinkSync(resolve(import.meta.dir, "../../node_modules"), join(scratch, "node_modules"));
		const result = await Bun.build({ entrypoints: [join(scratch, "preview.tsx")], target: "browser", format: "iife" });
		const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
		if (!result.success || !js) throw new Error(result.logs.join("\n"));
		const css = await Bun.file(resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
		const page = await browser.newPage();
		await page.route("http://localhost/preview", (route) => route.fulfill({ contentType: "text/html", body: `<head><meta charset="utf-8"></head><body class="bp6-dark"><style>${css}</style><div id="root"></div><script src="/preview.js"></script></body>` }));
		await page.route("http://localhost/preview.js", (route) => route.fulfill({ contentType: "text/javascript; charset=utf-8", body: js }));
		const peopleQueries: string[] = [];
		await page.route("**/gotham/api/users?*", (route) => {
			peopleQueries.push(new URL(route.request().url()).searchParams.get("q") ?? "");
			return route.fulfill({ status: 503 });
		});
		await page.route("**/gotham/api/groups?*", (route) => route.fulfill({ json: { data: [{ id: "crew", name: "Field crew", description: "Dispatch", members: [{ id: "alex", username: "alex", displayName: "Alex Rivera", email: "alex@example.com", initials: "AR" }] }] } }));
		await page.route("**/gotham/api/users/resolve", (route) => route.fulfill({ json: { data: {} } }));
		await page.goto("http://localhost/preview");
		const input = page.getByLabel("Add people or groups");
		await input.fill("Field");
		await page.getByRole("option", { name: /Field crew/ }).waitFor({ timeout: 5000 });
		const fieldCalls = peopleQueries.filter((query) => query === "Field").length;
		await page.keyboard.press("Enter");
		expect(await page.locator("output").innerText()).toBe("alex");
		expect(peopleQueries.filter((query) => query === "Field")).toHaveLength(fieldCalls);
	} finally {
		await browser.close();
		rmSync(scratch, { recursive: true, force: true });
	}
}, 240_000);
