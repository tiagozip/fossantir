const assert = require("node:assert/strict");
const { chromium } = require("playwright");
(async () => {
 const browser = await chromium.launch();
 try {
 const page = await browser.newPage();
 const errors = [];
 page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
 page.on('pageerror', error => errors.push(error.stack));
 await page.route('**/*', route => new URL(route.request().url()).hostname === 'localhost' ? route.continue() : route.abort());
 await page.request.get('http://localhost:5511/multipass/api/me');
 await page.goto('http://localhost:5511/workspace/notepad/view/ri.notepad.main.notepad.welcome');
 await page.waitForTimeout(12000);
 assert.match(await page.locator('[contenteditable=true]').innerText(), /Welcome to fossantir notepad/);
 const created = await page.request.put('http://localhost:5511/notepad/api/notepad/createCompassNotepad', { data: { notepadName: 'port browser check', contents: JSON.stringify([{type: 'paragraph', children: [{text: 'initial saved content'}]}]) } });
 const { createdNotepadRid } = await created.json();
 await page.goto(`http://localhost:5511/workspace/notepad/view/${createdNotepadRid}`);
 const editor = page.locator('[contenteditable=true]');
 await editor.waitFor();
 await page.waitForTimeout(3000);
 assert.match(await editor.innerText(), /initial saved content/);
 await editor.fill('browser edit persists');
 await page.waitForTimeout(3000);
 await page.reload();
 await editor.waitFor();
 await page.waitForTimeout(3000);
 assert.match(await editor.innerText(), /browser edit persists/);
 assert.deepEqual(errors.filter(error => !error.includes('Permissions policy violation: unload')), []);
 console.log(JSON.stringify({errors, text: await editor.innerText(), createdNotepadRid}));
 } finally { await browser.close(); }
})();
