import { currentUser } from "../lib/current-user";
import { purgeDemoData } from "../lib/demo-purge";
import { extraSeedStatus, registerExtraSeed } from "../lib/seed-extra";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/seed";

const svc: Service = {
	name: "seed",
	prefix,
	handle: async ({ path, method }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		const rest = path.slice(prefix.length);

		if (rest === "/load" && method === "POST") {
			const added = registerExtraSeed();
			return json({ loaded: true, added, alreadyLoaded: added.length === 0 });
		}

		if (rest === "/status" && method === "GET") return json(extraSeedStatus());

		if (rest === "/purge-demo" && method === "POST")
			return json({ dryRun: false, removed: await purgeDemoData() });

		if (rest === "/purge-demo" && method === "GET")
			return json({ dryRun: true, removed: await purgeDemoData({ dryRun: true }) });

		return undefined;
	},
};

export default svc;
