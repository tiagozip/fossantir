const { spawnSync } = require("node:child_process");
const { capToken } = require("../cap-token.cjs");

const [base, username, password] = process.argv.slice(2);

const run = async () => {
	const origin = new URL(base).origin;
	const login = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username, password }),
	});
	if (!login.ok) throw new Error(`login failed: ${login.status}`);
	const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
	const request = async (path, options = {}) => {
		const response = await fetch(new URL(path, origin), {
			...options,
			headers: { cookie, origin, ...options.headers },
			redirect: "manual",
		});
		if (!response.ok && response.status !== 302)
			throw new Error(`${response.status}: ${await response.text()}`);
		return response;
	};
	const json = async (method, path, body) => (await request(path, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	})).json();
	const redirectUri = `${origin}/workspace/oauth2-clients`;
	const app = await json("POST", "/third-party-application-service/api/applications", { name: "OAuth callback verification" });
	const inbound = await json("POST", `/third-party-application-service/api/applications/${app.rid}/clients`, {
		name: "OAuth callback verification", redirectUris: [redirectUri],
	});
	const outbound = await json("POST", "/oauth2-clients/api/clients", {
		name: "OAuth callback verification",
		redirectUris: [redirectUri],
		authorizationEndpoint: `${origin}/multipass/api/oauth2/authorize`,
		tokenEndpoint: `${origin}/multipass/api/oauth2/token`,
		externalClientId: inbound.clientId,
		externalClientSecret: inbound.clientSecret,
		scopes: ["api:use-ontologies-read"],
	});
	if (!outbound.id) throw new Error("client creation did not reach the outbound OAuth service");
	const session = await json("POST", `/oauth2-clients/api/clients/${outbound.id}/sessions`, {});
	const authorization = new URL(session.authorizationUri);
	const consent = await request(authorization);
	if (!(await consent.text()).includes("Authorize OAuth callback verification"))
		throw new Error("missing consent page");
	authorization.searchParams.set("decision", "allow");
	const allowed = await request(authorization.pathname, { method: "POST", body: authorization.searchParams });
	const callback = new URL(allowed.headers.get("location"));
	const sweep = spawnSync(process.execPath, ["scripts/shells/sweep.cjs", origin, username, password, callback.pathname + callback.search], {
		encoding: "utf8", env: process.env, timeout: 90000,
	});
	if (sweep.status !== 0) throw new Error(sweep.stderr || "sweep failed");
	const results = JSON.parse(sweep.stdout);
	const result = results[0];
	if (!result.text.includes("The authorization process succeeded!") || result.errors.length || result.consoleErrors || result.chunk404 || result.stubs.length || result.failed.length)
		throw new Error(JSON.stringify(results));
	const states = await json("PUT", "/oauth2-clients/api/v0/clients/states/forUser", { clientRids: [outbound.rid] });
	if (!states.values[0]?.isAuthorized) throw new Error("callback did not store a grant");
	const token = await json("PUT", `/oauth2-clients/api/v0/clients/${outbound.rid}/token/highTrust`, {});
	const ontologies = await fetch(`${origin}/api/v2/ontologies`, { headers: { authorization: `Bearer ${token.accessToken}` } });
	if (!ontologies.ok || !(await ontologies.json()).data.length) throw new Error("stored OAuth token cannot read ontologies");
	console.log(JSON.stringify({
		sweep: results.map((entry) => ({ ...entry, route: "/workspace/oauth2-clients?code=<one-time-code>&state=<session-state>" })),
		isAuthorized: true,
		storedTokenReadsOntologies: true,
	}, null, 2));
};

run().catch((error) => { console.error(error); process.exitCode = 1; });
