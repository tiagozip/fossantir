import { expect, test } from "bun:test";
import { operationDispatch } from "./operation-dispatch";

const execute = (command: string, files: unknown[] = []) =>
	operationDispatch("POST", "/code-environment-executor/api/executor/v2/execute", {
		environment: { type: "preset", preset: "DEFAULT" },
		files,
		command: { type: "bash", bash: { command } },
	});
const fullFile = (path: string, text: string) => ({
	type: "fullFile",
	fullFile: { path, mediaType: "TEXT_CSV", content: { type: "binary", binary: Buffer.from(text).toString("base64") } },
});

test("v2 execution stages the request files and returns the files the command wrote", async () => {
	const { status, data } = await execute("cat in/a.csv && tr a-z A-Z < in/a.csv > out.csv && echo more >> in/b.csv", [fullFile("in/a.csv", "x,y\n"), fullFile("in/b.csv", "b\n")]);
	expect(status).toBe(200);
	expect(data.executeOutput.commandOutput).toEqual({ stdout: "x,y\n", stderr: "", exitCode: 0 });
	const files = Object.fromEntries(data.files.map((file: any) => [file.fullFile.path, Buffer.from(file.fullFile.content.binary, "base64").toString()]));
	expect(files).toEqual({ "out.csv": "X,Y\n", "in/b.csv": "b\nmore\n" });
	expect(data.files.every((file: any) => file.type === "fullFile" && file.fullFile.mediaType === "TEXT_CSV" && file.fullFile.content.type === "binary")).toBe(true);
	expect((await execute("ls")).data.files).toEqual([]);
});

test("v2 execution rejects staged files outside the working directory", async () => {
	expect((await execute("true", [fullFile("../escape.csv", "x")])).status).toBe(400);
	expect((await execute("true", [{ type: "fullFile", fullFile: { path: "a.csv" } }])).status).toBe(400);
});
