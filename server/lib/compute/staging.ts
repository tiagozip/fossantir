import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "./http";

const dir = () => {
	const path = env("FOSSANTIR_COMPUTE_STAGING_DIR") ?? join(tmpdir(), "fossantir-compute-staging");
	mkdirSync(path, { recursive: true });
	return path;
};

const limitBytes = () => Number(env("FOSSANTIR_COMPUTE_STAGING_GB") ?? 50) * 1024 ** 3;

const sizes = new Map<string, number>();

const used = () => [...sizes.values()].reduce((sum, size) => sum + size, 0);

const reserve = (key: string, bytes: number) => {
	const previous = sizes.get(key) ?? 0;
	if (used() - previous + bytes > limitBytes())
		throw new Error(
			`the compute staging area is full, raise FOSSANTIR_COMPUTE_STAGING_GB above ${limitBytes() / 1024 ** 3}`,
		);
};

export const blobPath = (key: string) =>
	join(dir(), createHash("sha256").update(key).digest("hex"));

export const hasBlob = (key: string) => existsSync(blobPath(key));

export const stageBytes = (key: string, data: string | Uint8Array) => {
	const bytes = typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
	reserve(key, bytes);
	writeFileSync(blobPath(key), data);
	sizes.set(key, bytes);
};

export const stageCopy = (key: string, source: string) => {
	const bytes = statSync(source).size;
	reserve(key, bytes);
	copyFileSync(source, blobPath(key));
	sizes.set(key, bytes);
};

export const stageStream = async (key: string, body: ReadableStream<Uint8Array> | null) => {
	const path = blobPath(key);
	const sink = Bun.file(path).writer();
	let bytes = 0;
	try {
		for await (const chunk of body ?? new ReadableStream()) {
			bytes += chunk.byteLength;
			reserve(key, bytes);
			sink.write(chunk);
		}
		await sink.end();
	} catch (error) {
		await sink.end();
		rmSync(path, { force: true });
		sizes.delete(key);
		throw error;
	}
	sizes.set(key, bytes);
	return bytes;
};

export const removeBlob = (key: string) => {
	rmSync(blobPath(key), { force: true });
	sizes.delete(key);
};
