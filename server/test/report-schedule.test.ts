import { afterAll, expect, test } from "bun:test";
import net from "node:net";
import { createUser } from "../lib/accounts";
import report from "../services/report";
import recipes, { tickRecipes } from "../services/recipes";

const reportCall = async (path: string, method = "GET", input?: unknown) => {
	const url = new URL(`http://localhost${report.prefix}${path}`);
	const response = await report.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled report ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const recipeCall = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/recipes/api${path}`);
	const response = await recipes.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled recipe ${path}`);
	expect(response.status).toBeLessThan(300);
	return response.status === 204 ? null : response.json();
};

let workflowRid: string | undefined;
let reportRid: string | undefined;
afterAll(async () => {
	if (workflowRid) await recipeCall("DELETE", `/workflow/${workflowRid}`);
	if (reportRid) await reportCall(`/service/v0/${reportRid}`, "DELETE");
});

test("a scheduled report renders its current widgets and emails recipients on cadence", async () => {
	const messages: string[] = [];
	const smtp = net.createServer((socket) => {
		let data = false;
		let body = "";
		socket.write("220 test\r\n");
		socket.on("data", (chunk) => {
			for (const line of chunk.toString().split("\r\n")) {
				if (data) {
					if (line === ".") {
						data = false;
						messages.push(Buffer.from(body.split("Content-Transfer-Encoding: base64")[1] ?? "", "base64").toString());
						socket.write("250 queued\r\n");
					} else body += line;
					continue;
				}
				if (!line) continue;
				if (line === "DATA") {
					data = true;
					socket.write("354 go\r\n");
				} else if (line === "QUIT") socket.end("221 bye\r\n");
				else socket.write("250 ok\r\n");
			}
		});
	});
	await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
	const port = (smtp.address() as net.AddressInfo).port;
	process.env.FOSSANTIR_SMTP_URL = `smtp://127.0.0.1:${port}`;
	try {
		const recipient = await createUser({ username: `report-${crypto.randomUUID()}`, email: `report-${crypto.randomUUID()}@example.com`, displayName: "Report recipient", password: `Schedule-${crypto.randomUUID()}!` });
		const created = await reportCall("/service/v0/create", "POST", { name: "Weekly health", description: "", parentFolderId: "ri.compass.main.folder.home" });
		reportRid = created.rid;
		await reportCall(`/service/v1/${reportRid}/add`, "POST", { widgetType: "TEXT", widgetState: { version: "0.2.0", contentV2: { ops: [{ insert: "Pipeline availability is 99.9%" }] } } });
		const now = new Date();
		const minute = String(now.getUTCMinutes()).padStart(2, "0");
		const hour = String(now.getUTCHours()).padStart(2, "0");
		const day = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"][now.getUTCDay()];
		const workflow = await recipeCall("PUT", "/workflow/create", {
			name: "Weekly report delivery",
			schedule: { type: "timeBased", timeBased: { type: "repeating", repeating: [{ start: new Date(now.getTime() - 120_000).toISOString(), zoneDisplayString: "UTC", cadence: { type: "weekBased", weekBased: { dayOfWeek: day, timesOfDay: [`${hour}:${minute}`] } } }] } },
			units: [{ type: "email", email: { recipients: [recipient.id], subject: "Weekly health", body: [{ type: "paragraph", paragraph: { text: "Attached report follows." } }], attachments: [{ type: "report", report: { id: reportRid, parameters: {} } }] } }],
		});
		workflowRid = workflow.workflow.rid;
		expect(await tickRecipes(new Date(now.getTime() + 7 * 24 * 60 * 60_000 + 60_000))).toBe(1);
		expect(messages).toHaveLength(1);
		expect(messages[0]).toContain("Attached report follows.");
		expect(messages[0]).toContain("Report: Weekly health");
		expect(messages[0]).toContain("Pipeline availability is 99.9%");
		const history = await recipeCall("GET", `/workflow/${workflowRid}/runHistory`);
		expect(history[0].status.type).toBe("success");
	} finally {
		delete process.env.FOSSANTIR_SMTP_URL;
		smtp.close();
	}
}, 60000);
