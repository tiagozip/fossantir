import { workerSource } from "./worker-source";

const write = (value: unknown) => {
	process.stdout.write(`${JSON.stringify(value)}\n`);
};
const worker = new Worker(URL.createObjectURL(new Blob([workerSource])));
worker.onerror = (event) =>
	write({ type: "crashed", message: event.message || "worker crashed" });
let buffered = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
	buffered += chunk;
	for (let index = buffered.indexOf("\n"); index >= 0; index = buffered.indexOf("\n")) {
		const line = buffered.slice(0, index);
		buffered = buffered.slice(index + 1);
		if (!line) continue;
		try {
			worker.postMessage(JSON.parse(line));
		} catch {}
	}
});
