export const workerSource = `
const realFetchBlocked = () => {
	throw new Error("network access is disabled in functions");
};
const post = (() => {
	const { writeSync } = require("fs");
	const encoder = new TextEncoder();
	return (value) => {
		const bytes = encoder.encode(JSON.stringify(value) + "\\n");
		for (let offset = 0; offset < bytes.length; ) offset += writeSync(1, bytes, offset);
	};
})();
const onMessage = (handler) => {
	self.onmessage = (event) => handler(event.data);
};
const pending = new Map();
let nextRpc = 1;
const rpc = (method, args) =>
	new Promise((resolve, reject) => {
		const id = nextRpc++;
		pending.set(id, { resolve, reject });
		post({ type: "rpc", id, method, args });
	});
const format = (value) => {
	if (typeof value === "string") return value;
	if (value instanceof Error) return value.stack ?? value.message;
	try {
		return JSON.stringify(value) ?? String(value);
	} catch {
		return String(value);
	}
};
let logCount = 0;
const logger = (level) => (...parts) => {
	if (logCount++ >= 500) return;
	post({
		type: "log",
		level,
		message: parts.map(format).join(" ").slice(0, 4000),
		time: Date.now(),
	});
};
const consoleShim = {
	log: logger("info"),
	info: logger("info"),
	debug: logger("debug"),
	warn: logger("warn"),
	error: logger("error"),
};
const ctx = Object.freeze({
	objects: Object.freeze({
		page: (objectSet, options) => rpc("page", [objectSet, options ?? {}]),
		load: (rids) => rpc("load", [rids]),
	}),
	log: consoleShim.log,
	started: () => post({ type: "started" }),
});
const describeError = (error) => ({
	name: error?.name ?? "Error",
	message: String(error?.message ?? error),
	stacktrace: String(error?.stack ?? ""),
});
const run = async (job) => {
	for (const name of ["WebSocket", "XMLHttpRequest", "EventSource", "Bun", "process"]) {
		try {
			Object.defineProperty(globalThis, name, { value: undefined, configurable: true, writable: true });
		} catch {}
	}
	globalThis.fetch = realFetchBlocked;
	globalThis.console = consoleShim;
	try {
		const url = URL.createObjectURL(new Blob([job.js], { type: "text/javascript" }));
		const mod = await import(url);
		URL.revokeObjectURL(url);
		const fn = mod[job.entry];
		if (typeof fn !== "function")
			throw Object.assign(new Error("entry " + job.entry + " is not an exported function"), { name: "EntryNotFound" });
		const args = job.params.map((name) => job.values[name]);
		const value = await fn(...args, ctx);
		post({ type: "done", value: value === undefined ? null : value });
	} catch (error) {
		post({ type: "failed", error: describeError(error) });
	}
};
onMessage((message) => {
	if (message.type === "run") return run(message);
	const entry = pending.get(message.id);
	if (!entry) return;
	pending.delete(message.id);
	if (message.error) entry.reject(new Error(message.error));
	else entry.resolve(message.value);
});
post({ type: "ready" });
`;
