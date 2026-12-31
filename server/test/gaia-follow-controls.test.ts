import {expect, test} from "bun:test";
import {chromium} from "playwright";
import {createFollowAlong} from "../lib/gaia-follow-along";

test("mounted controls join and hand off one session between two browser contexts", async () => {
	const build = await Bun.build({entrypoints:[`${import.meta.dir}/fixtures/gaia-follow-controls.tsx`], target:"browser", define:{"process.env.NODE_ENV":'"production"'}});
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0].text();
	const sessions = createFollowAlong();
	let viewerOffline = false;
	let handoffAttempts = 0;
	const server = Bun.serve({port:0, async fetch(req) {
		const url = new URL(req.url);
		if (url.pathname === "/fixture.js") return new Response(script, {headers:{"Content-Type":"text/javascript; charset=utf-8"}});
		if (url.pathname === "/") return new Response('<!doctype html><div id="root"></div><script src="/fixture.js"></script>', {headers:{"Content-Type":"text/html; charset=utf-8"}});
		const name = req.headers.get("cookie") === "who=Ada" ? "Ada" : "Ben";
		if (name === "Ben" && viewerOffline && url.pathname.endsWith("/heartbeat")) return new Response(null, {status:503});
		if (url.pathname.endsWith("/handoff") && ++handoffAttempts === 1) {
			return Response.json({errorName:"Gotham:FollowAlongStaleRevision"}, {status:409});
		}
		return await sessions.handle({id:name, username:name, displayName:name, email:"", isAdmin:false},url.pathname,req.method,url,() => req.json(),{canReadMap:async id => id === "map",canReadSelection:async () => true,limitAdmission:() => undefined}) ?? new Response(null,{status:404});
	}});
	try {
		const browser = await chromium.launch();
		try {
			const open = async (name:string) => {
				const page = await browser.newPage();
				await page.context().addCookies([{name:"who", value:name, url:server.url.href}]);
				await page.goto(server.url.href);
				return page;
			};
			const [ada, ben] = await Promise.all([open("Ada"),open("Ben")]);
			await ada.getByRole("button",{name:"Start Follow Along"}).click();
			const code = await ada.getByLabel("Share session code").inputValue();
			const join = ben.getByLabel("Session code",{exact:true});
			await join.fill(code);
			expect(await join.evaluate(input => input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", isComposing:true, bubbles:true, cancelable:true})))).toBe(true);
			expect(await join.evaluate(input => input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", keyCode:229, bubbles:true, cancelable:true})))).toBe(true);
			await join.press("Enter");
			await ben.getByText("Following Ada",{exact:true}).waitFor();
			viewerOffline = true;
			await ben.getByText("Reconnecting to Follow Along…", {exact:true}).waitFor({timeout: 5_000});
			viewerOffline = false;
			await ben.getByText("Following Ada", {exact:true}).waitFor({timeout: 5_000});
			const recipients = ada.getByLabel("Hand off to");
			const firstId = await recipients.selectOption({label:"Ben"});
			await ben.getByRole("button", {name:"Leave Follow Along"}).click();
			await join.fill(code);
			const [rejoined] = await Promise.all([
				ben.waitForResponse(response => response.url().endsWith("/join") && response.request().method() === "POST"),
				join.press("Enter"),
			]);
			const {participantId} = await rejoined.json();
			expect(participantId).not.toBe(firstId[0]);
			await recipients.selectOption({value:participantId, label:"Ben"});
			await ada.getByRole("button",{name:"Hand off",exact:true}).click();
			await ada.getByText("Following Ben",{exact:true}).waitFor();
			expect(await ben.getByLabel("Share session code").inputValue()).toBe(code);
			expect(handoffAttempts).toBe(2);
			await ben.getByRole("button",{name:"Leave Follow Along"}).click();
			await ada.getByRole("alert").waitFor();
			expect(await ada.getByRole("alert").textContent()).toContain("disconnected");
		} finally { await browser.close(); }
	} finally { server.stop(true); }
}, 240_000);
