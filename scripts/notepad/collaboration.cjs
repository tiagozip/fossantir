const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const assert = require("node:assert/strict");
const { capToken } = require("../cap-token.cjs");
const base = process.env.FOSSANTIR_URL ?? "http://localhost:6381";
const pw = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "";
(async () => {
  const browser = await chromium.launch();
  const login = async (username, password) => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const r = await ctx.request.post(`${base}/login/password`, { data: { capToken: await capToken(base), username, password }, headers: { origin: base } });
    assert.equal(r.status(), 200);
    return ctx;
  };
  const admin = await login("admin", pw);
  await admin.request.post(`${base}/fossantir/api/admin/users`, { data: { username: "bob", password: "Bob-pass-12345!", displayName: "Bob Builder", email: "bob@example.com" }, headers: { origin: base } });
  const bob = await login("bob", "Bob-pass-12345!");
  const rid = (await (await admin.request.put(`${base}/notepad/api/notepad/createCompassNotepad`, { data: { notepadName: "Collab check 2", contents: JSON.stringify([{ type: "paragraph", children: [{ text: "Shared paragraph one" }] }, { type: "paragraph", children: [{ text: "Shared paragraph two" }] }]) } })).json()).createdNotepadRid;
  const errors = [];
  const watch = (page, key) => {
    page.on("pageerror", (e) => errors.push(`${key} pageerror ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("unload") && !m.text().includes("SSE endpoint")) errors.push(`${key} console ${m.text().slice(0, 300)}`); });
  };
  const pa = await admin.newPage();
  await pa.clock.install();
  watch(pa, "a");
  let dropping = false;
  let dropped = 0;
  const sent = [];
  await pa.routeWebSocket(/notepad-yjs-collaboration/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => { sent.push(String(m)); server.send(m); });
    server.onMessage((m) => {
      if (dropping && String(m).includes('"documentUpdates"')) { dropped++; return; }
      ws.send(m);
    });
  });
  await pa.goto(`${base}/workspace/notepad/view/${rid}`);
  await pa.getByText("Shared paragraph one").waitFor({ timeout: 60000 });
  const pb = await bob.newPage();
  watch(pb, "b");
  await pb.goto(`${base}/workspace/notepad/view/${rid}`);
  await pb.getByText("Shared paragraph one").waitFor({ timeout: 60000 });
  await pb.getByText("Shared paragraph two").click();
  await pb.waitForTimeout(2500);
  await pa.clock.runFor(3000);
  await pa.locator(".notepad-components__all-collaborators-bar__19qtvhk, [class*='notepad-app__'] [class*='avatar'], [class*='user-avatar']").first().waitFor({ state: "attached", timeout: 10000 }).catch(() => {});
  const indicators = await pa.locator("[class*='slate-rich-text-editor__indicator-wrapper']").count();
  console.log("active-user block indicators on admin page:", indicators);
  assert.ok(indicators >= 1);
  

  dropping = true;
  await pb.keyboard.press("End");
  await pb.keyboard.type(" plus bob edit");
  await pb.waitForResponse((r) => r.url().endsWith("/applyDocumentUpdates") && r.status() === 200, { timeout: 15000 });
  await pa.clock.runFor(2000);
  await pa.waitForTimeout(500);
  console.log("dropped documentUpdates frames to admin:", dropped);
  assert.ok(dropped >= 1);
  assert.equal(await pa.getByText("Shared paragraph two plus bob edit").count(), 0);
  dropping = false;
  await pa.clock.runFor(121000);
  await pa.getByText("Shared paragraph two plus bob edit").waitFor({ timeout: 15000 });
  console.log("admin converged after latestClientDocumentStateVector tick");
  assert.ok(sent.some((m) => m.includes("latestClientDocumentStateVector")));
  const stored = await (await admin.request.get(`${base}/notepad/api/notepad/${rid}`)).json();
  assert.ok(stored.contents.includes("plus bob edit"));
  await pb.close();
  await pa.clock.runFor(2000);
  await pa.waitForTimeout(500);
  assert.equal(await pa.locator("[class*='slate-rich-text-editor__indicator-wrapper']").count(), 0);
  console.log("indicator cleared after bob left");
  console.log("errors", errors);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
