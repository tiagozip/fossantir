import {
	bulkDecrypt,
	bulkEncrypt,
	CipherError,
	channelView,
	createChannel,
	createLicense,
	decryptSelections,
	deleteChannel,
	editLicense,
	getChannel,
	getLicense,
	isProbabilistic,
	licensesOf,
	licenseView,
	markCompromised,
	namedLicenseView,
	rateLimitsForChannel,
	type RequestType,
	requestCount,
	revokeLicense,
} from "../lib/cipher";
import { authorize, READ, WRITE } from "../lib/access";
import { viewedResources } from "./people";
import { type Ctx, json } from "../router";

const PREFIX = "/bellaso/api";
const componentLookups = new Map([
	["/cipher-registry/getEncrypter", { ridField: "encrypterRid", byLicense: false }],
	["/cipher-registry/getEncrypterByRid", { ridField: "encrypterRid", byLicense: false }],
	["/cipher-registry/getEncrypterForCipherLicense", { ridField: "encrypterRid", byLicense: true }],
	["/cipher-registry/getDecrypter", { ridField: "decrypterRid", byLicense: false }],
	["/cipher-registry/getDecrypterByRid", { ridField: "decrypterRid", byLicense: false }],
	["/cipher-registry/getDecrypterForCipherLicense", { ridField: "decrypterRid", byLicense: true }],
]);

const failure = (error: CipherError) =>
	json(
		{
			errorCode: error.errorCode,
			errorName: error.errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: error.parameters,
		},
		{ status: error.status },
	);

const requestTypeOf = (ctx: Ctx): RequestType | undefined => {
	const value = ctx.url.searchParams.get("requestType");
	return value === "ENCRYPT" || value === "DECRYPT" ? value : undefined;
};

const channelAllowed = async (rid: string) => (await authorize(rid, WRITE)).allowed;

const route = async (ctx: Ctx, path: string) => {
	const { method, url } = ctx;
	const channelRid = url.searchParams.get("cipherChannelRid") ?? "";
	const licenseRid = url.searchParams.get("cipherLicenseRid") ?? "";
	const notFound = (name: string) =>
		failure(new CipherError(404, "NOT_FOUND", name));

	if (method === "POST" && path === "/cipher-evaluation/bulkDecryptV2") {
		return json(await bulkDecrypt(await ctx.body(), channelAllowed));
	}
	if (method === "POST" && path === "/cipher-evaluation/bulkEncryptV2")
		return json(await bulkEncrypt(await ctx.body()));
	if (method === "POST" && path === "/cipher-evaluation/decryptSelections")
		return json(await decryptSelections(await ctx.body()));
	if (method === "GET" && path === "/cipher-evaluation/getRateLimitsForChannel") {
		const requestType = requestTypeOf(ctx);
		if (!requestType)
			return failure(
				new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument"),
			);
		return json(await rateLimitsForChannel(channelRid, requestType));
	}
	if (method === "GET" && path === "/cipher-evaluation/getMyRequestCount") {
		const requestType = requestTypeOf(ctx);
		if (!requestType)
			return failure(
				new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument"),
			);
		const usage = await requestCount(licenseRid, requestType);
		return usage ? json(usage) : new Response(null, { status: 204 });
	}

	if (method === "POST" && path === "/cipher-registry/createCipherChannelWithKeys") {
		const cipherChannel = channelView(await createChannel(await ctx.body()));
		viewedResources.set(cipherChannel.cipherChannelRid, new Date().toISOString());
		return json({ cipherChannel });
	}
	if (method === "POST" && path === "/cipher-registry/markCipherChannelAsCompromised") {
		const body = await ctx.body();
		await markCompromised(typeof body === "string" ? body : (body?.cipherChannelRid ?? ""));
		return new Response(null, { status: 204 });
	}
	if (method === "GET" && path === "/cipher-registry/getCipherChannel") {
		const channel = await getChannel(channelRid);
		return channel
			? json(channelView(channel))
			: notFound("Default:NotFound");
	}
	if (
		method === "GET" &&
		(path === "/cipher-registry/getAllCipherLicensesForChannel" ||
			path === "/cipher-registry/getCipherLicensesForChannel" ||
			path === "/cipher-registry/getAccessibleCipherLicensesForChannel")
	) {
		if (!(await getChannel(channelRid)))
			return notFound("Default:NotFound");
		const licenses = await licensesOf(channelRid);
		if (path !== "/cipher-registry/getAccessibleCipherLicensesForChannel")
			return json(await Promise.all(licenses.map(namedLicenseView)));
		const decisions = await Promise.all(licenses.map(({ rid }) => authorize(rid, READ)));
		return json(
			await Promise.all(licenses.filter((_, index) => decisions[index].allowed).map(namedLicenseView)),
		);
	}
	if (method === "DELETE" && path === "/cipher-registry/deleteCipherChannel") {
		await deleteChannel(channelRid);
		return new Response(null, { status: 204 });
	}
	if (method === "GET" && path === "/cipher-registry/isChannelProbabilistic") {
		const channel = await getChannel(channelRid);
		return channel
			? json(isProbabilistic(channel))
			: notFound("Default:NotFound");
	}
	const component = method === "GET" ? componentLookups.get(path) : undefined;
	if (component) {
		const rid = component.byLicense
			? (await getLicense(licenseRid))?.channelRid
			: url.searchParams.get(component.ridField);
		if (!rid) return notFound("Default:NotFound");
		const channel = await getChannel(rid);
		if (!channel) return notFound("Default:NotFound");
		if (component.ridField === "decrypterRid" && (channel.cipherType === "SHA_256_V1" || channel.cipherType === "SHA_512_V1"))
			return notFound("Default:NotFound");
		return json({
			[component.ridField]: channel.rid,
			cipherChannelRid: channel.rid,
			cipherType: channel.cipherType,
			cipherTextVersion: channel.cipherTextVersion,
		});
	}

	if (method === "POST" && path === "/license-registry/createCipherLicense") {
		const licenseRid = await createLicense(await ctx.body());
		viewedResources.set(licenseRid, new Date().toISOString());
		return json(licenseRid);
	}
	if (method === "POST" && path === "/license-registry/editCipherLicense") {
		await editLicense(await ctx.body());
		return new Response(null, { status: 204 });
	}
	if (method === "POST" && path === "/license-registry/revokeCipherLicense") {
		const body = await ctx.body();
		await revokeLicense(typeof body === "string" ? body : (body?.cipherLicenseRid ?? ""));
		return new Response(null, { status: 204 });
	}
	if (method === "GET" && path === "/license-registry/getCipherLicense") {
		const license = await getLicense(licenseRid);
		return license
			? json(licenseView(license))
			: notFound("Default:NotFound");
	}
	if (method === "GET" && path === "/license-registry/getNamedCipherLicense") {
		const license = await getLicense(licenseRid);
		return license
			? json(await namedLicenseView(license))
			: notFound("Default:NotFound");
	}
	if (method === "GET" && path === "/license-registry/isValidCipherChannel") {
		const license = await getLicense(licenseRid);
		if (!license) return notFound("Default:NotFound");
		return json((await getChannel(license.channelRid)) !== undefined);
	}
	return undefined;
};

export const bellasoService = {
	name: "bellaso",
	prefix: PREFIX,
	handle: async (ctx: Ctx) => {
		const path = ctx.path.startsWith(PREFIX)
			? ctx.path.slice(PREFIX.length)
			: ctx.path;
		try {
			const response = await route(ctx, path);
			if (response) return response;
		} catch (error) {
			if (error instanceof CipherError) return failure(error);
			throw error;
		}
		console.log(`[bellaso] UNHANDLED ${ctx.method} ${path}`);
		return undefined;
	},
};
