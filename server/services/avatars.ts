import { AvatarError, MAX_AVATAR_BYTES, removeAvatar, saveAvatar, serveAvatar } from "../lib/avatars";
import { currentUser } from "../lib/current-user";
import { checkRateLimit } from "../lib/rate-limit";
import { json, type Service } from "../router";

const svc: Service = {
	name: "avatars",
	prefix: "/avatars/api",
	handle: async ({ req, path, method }) => {
		const match = /^\/avatars\/api\/users\/([^/]+)$/.exec(path);
		if (!match) return undefined;
		const me = currentUser();
		const userId = match[1] === "me" ? me.id : match[1];
		if (method === "GET" || method === "HEAD") return checkRateLimit("read", req) ?? serveAvatar(req, userId);
		const limited = checkRateLimit("pgWrite", req);
		if (limited) return limited;
		if (method === "PUT") {
			if (userId !== me.id) return json({ errorCode: "PERMISSION_DENIED", errorName: "Avatars:NotYourAvatar" }, 403);
			const declared = Number(req.headers.get("content-length"));
			if (declared > MAX_AVATAR_BYTES) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Avatars:InvalidImage", error: "the image is larger than 1 MB" }, 413);
			try {
				const hash = await saveAvatar(me.id, new Uint8Array(await req.arrayBuffer()));
				return json({ hash });
			} catch (e) {
				if (e instanceof AvatarError) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Avatars:InvalidImage", error: e.message }, 400);
				throw e;
			}
		}
		if (method === "DELETE") {
			if (userId !== me.id && !me.isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Avatars:NotYourAvatar" }, 403);
			await removeAvatar(userId);
			return new Response(null, { status: 204 });
		}
		return json({ errorCode: "INVALID_ARGUMENT", errorName: "Avatars:MethodNotAllowed" }, 405);
	},
};

export default svc;
