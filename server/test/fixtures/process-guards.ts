import { installProcessGuards } from "../../lib/process-guards";

installProcessGuards();
Promise.reject(new Error("boom-rejection"));
await Bun.sleep(100);
console.log("alive after rejection");
setTimeout(() => {
	throw new Error("boom-exception");
}, 10);
await Bun.sleep(5000);
console.log("alive after exception");
