import { expect, test } from "bun:test";
import { createClient } from "@osdk/client";
import * as Dataset from "@osdk/foundry.datasets/Dataset";
import * as File from "@osdk/foundry.datasets/File";
import * as Transaction from "@osdk/foundry.datasets/Transaction";
import { login } from "./auth-server";
import { capabilityServer } from "./capability-server";

 test("platform sdk datasets create, upload, commit and read through bearer auth", async () => {
	const server = await capabilityServer();
	try {
		const { response: signedIn, jwt: token } = await login(server.origin, "admin", "password123");
		expect(signedIn.status).toBe(200);
		expect(token).toBeTruthy();
		const client = createClient(server.origin, "ri.ontology.main.ontology.fossantir", async () => token);
		const name = `SDK ${crypto.randomUUID()}`;
		const dataset = await Dataset.create(client, { name, parentFolderRid: "ri.compass.main.folder.datasets" });
		expect(dataset.name).toBe(name);
		expect((await Dataset.get(client, dataset.rid)).parentFolderRid).toBe("ri.compass.main.folder.datasets");
		const opened = await Transaction.create(client, dataset.rid, { transactionType: "SNAPSHOT" });
		expect(opened.status).toBe("OPEN");
		const csv = "id,name\n1,Alice\n";
		const uploaded = await File.upload(client, dataset.rid, "folder/data.csv", new Blob([csv]), { transactionRid: opened.rid });
		expect(uploaded.transactionRid).toBe(opened.rid);
		expect((await File.list(client, dataset.rid)).data).toEqual([]);
		expect((await Transaction.commit(client, dataset.rid, opened.rid)).status).toBe("COMMITTED");
		expect((await File.list(client, dataset.rid)).data.map((file) => file.path)).toEqual(["folder/data.csv"]);
		const response = await File.content(client, dataset.rid, "folder/data.csv");
		expect(await response.text()).toBe(csv);
		const second = await File.upload(client, dataset.rid, "folder/data.csv", new Blob(["id,name\n2,Bob\n"]));
		expect(second.transactionRid).not.toBe(opened.rid);
		expect(await (await File.content(client, dataset.rid, "folder/data.csv", { endTransactionRid: opened.rid })).text()).toBe(csv);
		expect(await (await File.content(client, dataset.rid, "folder/data.csv")).text()).toContain("Bob");
		const unknown = await fetch(`${server.origin}/api/v2/datasets/ri.foundry.main.dataset.missing`, { headers: { authorization: `Bearer ${token}` } });
		expect(unknown.status).toBe(404);
		const noAuth = await fetch(`${server.origin}/api/v2/datasets/${dataset.rid}`);
		expect(noAuth.status).toBe(401);
	} finally {
		await server.stop();
	}
}, 360_000);
