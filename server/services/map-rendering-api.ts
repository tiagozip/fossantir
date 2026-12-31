import type { Ctx, Service } from "../router";
import service from "./map-rendering-service";

export default {
	name: "mapRenderingApi",
	prefix: service.prefix,
	handle: (ctx: Ctx) => service.handle(ctx),
} satisfies Service;
