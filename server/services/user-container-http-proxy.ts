import { kvGet } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { deployments } from "./code-workspaces";

const prefix = "/foundry-container-service/api/deployments";

const svc: Service = {
	name: "user-container-http-proxy",
	prefix,
	async handle({ path, method, body }) {
		const match = path
			.slice(prefix.length)
			.match(/^\/([^/]+)\/user-container-proxy\/(proxy|used-ports)$/);
		if (!match) return;
		const operation = match[2];
		if (!((method === "GET" && operation === "used-ports") || (method === "POST" && operation === "proxy"))) return;
		const deploymentRid = decodeURIComponent(match[1]);
		const deployment = deployments.find((item) => item.deploymentRid === deploymentRid);
		if (!deployment) return resourceNotFound("Compass:NotFound", { deploymentRid });
		await assertAccess(deployment.containerRid, method === "GET" ? READ : WRITE);
		const targets = (await kvGet<Record<string, string>>("user-container-http-proxy-targets", deploymentRid)) ?? {};
		const ports = Object.keys(targets).map(Number).filter((port) => Number.isInteger(port) && port > 0 && port <= 65535).sort((a, b) => a - b);
		if (operation === "used-ports") {
			const used = new Set(ports);
			let suggested = 50000;
			while (suggested <= 65535 && used.has(suggested)) suggested++;
			return json({
				usedPorts: ports.map((port) => ({ port })),
				...(suggested <= 65535 ? { suggestedFreePort: { port: suggested } } : {}),
			});
		}
		const input = await body();
		if (!input || typeof input !== "object" || !Number.isInteger(input.port) || !ports.includes(input.port))
			return invalidArgument("Default:InvalidArgument", { field: "port" });
		if (deployment.status !== "RUNNING") return json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, 409);
		const requestPath = input.path;
		const requestMethod = input.method;
		if (typeof requestPath !== "string" || /[\\\r\n]/.test(requestPath) || !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(requestMethod))
			return invalidArgument("Default:InvalidArgument", { field: "request" });
		const target = new URL(targets[String(input.port)]);
		const destination = new URL(requestPath.startsWith("/") ? requestPath : `/${requestPath}`, target);
		if (!["http:", "https:"].includes(target.protocol) || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(target.hostname) || Number(target.port) !== input.port || destination.origin !== target.origin || target.username || target.password)
			return invalidArgument("Default:InvalidArgument", { field: "path" });
		const headers = new Headers();
		for (const [key, value] of Object.entries(input.headers ?? {})) {
			if (typeof value !== "string" || /^(host|cookie|authorization|connection|content-length|transfer-encoding|proxy-.*|x-forwarded-.*)$/i.test(key)) continue;
			headers.set(key, value);
		}
		try {
			const response = await fetch(destination, {
				method: requestMethod,
				headers,
				body: ["GET", "HEAD"].includes(requestMethod) ? undefined : input.requestBody,
				redirect: "manual",
				signal: AbortSignal.timeout(10000),
			});
			return json({ statusCode: response.status, headers: Object.fromEntries([...response.headers].filter(([key]) => key !== "set-cookie")), responseBody: await response.text() });
		} catch {
			return json({ errorCode: "INTERNAL", errorName: "Default:Internal", parameters: { deploymentRid, port: input.port } }, 502);
		}
	},
};

export default svc;
