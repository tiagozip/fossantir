import { join } from "node:path";
import { readFileSync } from "node:fs";
import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/settings";
const ASSETS = join(import.meta.dir, "..", "..", "assets");
const LOGOS = ["pltcorp", "cat", "cat-bowtie"] as const;
type Logo = (typeof LOGOS)[number];

const defaults = { logo: "cat-bowtie" as Logo };

export const readSettings = async () => {
	const data = await kvGet<any>("fossantir-settings", "settings");
	return data ? { ...defaults, ...data } : { ...defaults };
};

const PLTCORP_MARK = `<svg viewBox="0 0 18 23" width="81" height="103" xmlns="http://www.w3.org/2000/svg"><path class="c" d="M16.718 16.653L9 20.013l-7.718-3.36L0 19.133 9 23l9-3.868-1.282-2.48zM9 14.738c-3.297 0-5.97-2.696-5.97-6.02C3.03 5.39 5.703 2.695 9 2.695c3.297 0 5.97 2.696 5.97 6.02 0 3.326-2.673 6.022-5.97 6.022zM9 0C4.23 0 .366 3.9.366 8.708c0 4.81 3.865 8.71 8.634 8.71 4.77 0 8.635-3.9 8.635-8.71C17.635 3.898 13.77 0 9 0z" fill-rule="evenodd"/></svg>`;

export const logoSvg = (logo: Logo, color: string) => {
	const raw =
		logo === "pltcorp"
			? PLTCORP_MARK
			: readFileSync(join(ASSETS, `logo-${logo}.svg`), "utf8");
	const forced = `<style>.c{fill:${color}}.o{stroke:${color}}</style>`;
	return raw
		.replace(/<style>[\s\S]*?<\/style>/, "")
		.replace(/(<svg[^>]*>)/, `$1${forced}`)
		.replace(/<path class="c"/g, `<path class="c" fill="${color}"`);
};

const svc: Service = {
	name: "fossantir-settings",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		if (rest === "" || rest === "/") {
			if (method === "GET") return json(await readSettings());
			if (method !== "PUT" && method !== "POST") return undefined;
			if (!currentUser().isAdmin)
				return json(
					{ error: "only admins can call this api" },
					{ status: 403 },
				);
			const req = (await body()) as { logo?: string };
			if (!LOGOS.includes(req?.logo as Logo))
				return json(
					{ error: `logo must be one of ${LOGOS.join(", ")}` },
					{ status: 400 },
				);
			const next = { ...(await readSettings()), logo: req.logo as Logo };
			await kvSet("fossantir-settings", "settings", next);
			return json(next);
		}
		if (rest === "/logo.svg") {
			const asked = url.searchParams.get("variant");
			const logo = LOGOS.includes(asked as Logo)
				? (asked as Logo)
				: (await readSettings()).logo;
			const color = /^#[0-9a-f]{3,6}$/i.test(
				url.searchParams.get("color") ?? "",
			)
				? (url.searchParams.get("color") as string)
				: "#fff";
			return new Response(logoSvg(logo, color), {
				headers: {
					"content-type": "image/svg+xml",
					"cache-control": "no-store",
				},
			});
		}
		return undefined;
	},
};

export default svc;
