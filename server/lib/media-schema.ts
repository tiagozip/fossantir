import { imageDimensions } from "./raster";

type Descriptor = {
	name: string;
	extension: string;
	format: Record<string, unknown>;
	MIMETypes: string[];
};

const format = (type: string) => ({ type, [type]: {} });

export const audioFormats: Record<string, Descriptor> = {
	flac: {
		name: "FLAC",
		extension: ".flac",
		format: format("flac"),
		MIMETypes: ["audio/flac", "audio/x-flac"],
	},
	mp2: { name: "MP2", extension: ".mp2", format: format("mp2"), MIMETypes: ["audio/mpeg"] },
	mp3: { name: "MP3", extension: ".mp3", format: format("mp3"), MIMETypes: ["audio/mpeg"] },
	mp4: {
		name: "MP4",
		extension: ".m4a",
		format: { type: "mp4", mp4: { type: "singleStream", singleStream: {} } },
		MIMETypes: ["audio/mp4", "audio/m4a", "audio/x-m4a"],
	},
	nistSphere: {
		name: "NIST SPHERE",
		extension: ".sph",
		format: format("nistSphere"),
		MIMETypes: ["application/octet-stream"],
	},
	ogg: {
		name: "Opus",
		extension: ".opus",
		format: {
			type: "ogg",
			ogg: { type: "singleStream", singleStream: { oggAudioFormat: format("opus") } },
		},
		MIMETypes: ["audio/opus"],
	},
	wav: {
		name: "WAV",
		extension: ".wav",
		format: format("wav"),
		MIMETypes: ["audio/x-pn-wav", "audio/wav", "audio/wave", "audio/x-wav", "audio/vnd.wave"],
	},
	webm: {
		name: "WEBM",
		extension: ".webm",
		format: { type: "webm", webm: { type: "singleStream", singleStream: {} } },
		MIMETypes: ["audio/webm"],
	},
};

export const documentFormats: Record<string, Descriptor> = {
	doc: {
		name: "DOC",
		extension: ".doc",
		format: format("doc"),
		MIMETypes: ["application/msword"],
	},
	docx: {
		name: "DOCX",
		extension: ".docx",
		format: format("docx"),
		MIMETypes: [
			"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		],
	},
	pdf: { name: "PDF", extension: ".pdf", format: format("pdf"), MIMETypes: ["application/pdf"] },
	pptx: {
		name: "PPTX",
		extension: ".pptx",
		format: format("pptx"),
		MIMETypes: [
			"application/vnd.openxmlformats-officedocument.presentationml.presentation",
		],
	},
	rtf: {
		name: "RTF",
		extension: ".rtf",
		format: format("rtf"),
		MIMETypes: ["application/rtf", "text/rtf", "application/x-rtf"],
	},
	txt: {
		name: "TXT",
		extension: ".txt",
		format: format("txt"),
		MIMETypes: ["text/plain; charset=utf-8"],
	},
};

export const imageFormats: Record<string, Descriptor> = {
	bmp: { name: "BMP", extension: ".bmp", format: format("bmp"), MIMETypes: ["image/bmp"] },
	jp2k: { name: "JP2K", extension: ".jp2", format: format("jp2k"), MIMETypes: ["image/jp2"] },
	jpg: {
		name: "JPEG",
		extension: ".jpg, .jpeg",
		format: format("jpg"),
		MIMETypes: ["image/jpeg"],
	},
	nitf: {
		name: "NITF",
		extension: ".nitf, .ntf",
		format: format("nitf"),
		MIMETypes: ["image/nitf", "application/vnd.nitf"],
	},
	png: { name: "PNG", extension: ".png", format: format("png"), MIMETypes: ["image/png"] },
	tiff: {
		name: "TIFF",
		extension: ".tiff, .tif",
		format: format("tiff"),
		MIMETypes: ["image/tiff"],
	},
	webp: { name: "WebP", extension: ".webp", format: format("webp"), MIMETypes: ["image/webp"] },
};

export const tiledFormats: Record<string, Descriptor> = {
	cog: {
		name: "COG",
		extension: ".tiff, .tif",
		format: format("cog"),
		MIMETypes: ["image/tiff"],
	},
	nitf: {
		name: "NITF",
		extension: ".nitf, .ntf",
		format: format("nitf"),
		MIMETypes: ["image/nitf", "application/vnd.nitf"],
	},
	pyramidalTiff: {
		name: "PTIFF",
		extension: ".tiff, .tif",
		format: format("pyramidalTiff"),
		MIMETypes: ["image/tiff"],
	},
	tiff: {
		name: "TIFF",
		extension: ".tiff, .tif",
		format: format("tiff"),
		MIMETypes: ["image/tiff"],
	},
};

export const tiledFormatCompatibility: Record<string, string[]> = {
	cog: ["tiff"],
	nitf: [],
	pyramidalTiff: [],
	tiff: [],
};

export const spreadsheetFormats: Record<string, Descriptor> = {
	xlsx: {
		name: "XLSX",
		extension: ".xlsx",
		format: format("xlsx"),
		MIMETypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
	},
	csv: { name: "CSV", extension: ".csv", format: format("csv"), MIMETypes: ["text/csv"] },
};

export const videoFormats: Record<string, Descriptor> = {
	mkv: {
		name: "MKV",
		extension: ".mkv",
		format: format("mkv"),
		MIMETypes: ["video/x-matroska"],
	},
	mov: {
		name: "MOV",
		extension: ".mov",
		format: format("mov"),
		MIMETypes: ["video/quicktime"],
	},
	mp4: { name: "MP4", extension: ".mp4", format: format("mp4"), MIMETypes: ["video/mp4"] },
	ts: { name: "TS", extension: ".ts", format: format("ts"), MIMETypes: ["video/mp2t"] },
	webm: { name: "WEBM", extension: ".webm", format: format("webm"), MIMETypes: ["video/webm"] },
};

export const emailFormats: Record<string, Descriptor> = {
	eml: { name: "EML", extension: ".eml", format: format("eml"), MIMETypes: ["message/rfc822"] },
};

export const model3dFormats: Record<string, Descriptor> = {
	las: {
		name: "LAS",
		extension: ".las",
		format: format("las"),
		MIMETypes: ["application/vnd.las", "application/octet-stream"],
	},
	ply: {
		name: "PLY",
		extension: ".ply",
		format: format("ply"),
		MIMETypes: ["model/vnd.ply", "application/ply", "application/x-ply", "text/plain"],
	},
	obj: {
		name: "OBJ",
		extension: ".obj",
		format: format("obj"),
		MIMETypes: ["model/obj", "text/plain"],
	},
};

export const cadFormats: Record<string, Descriptor> = {
	step: {
		name: "STEP",
		extension: ".step",
		format: format("step"),
		MIMETypes: ["model/step", "application/octet-stream", "text/plain"],
	},
};

const tables: Record<string, Record<string, Descriptor>> = {
	audio: audioFormats,
	document: documentFormats,
	imagery: imageFormats,
	tiledFormat: tiledFormats,
	spreadsheet: spreadsheetFormats,
	video: videoFormats,
	email: emailFormats,
	model3d: model3dFormats,
	cad: cadFormats,
};

const supported: Record<string, string[]> = {
	audio: ["wav", "flac", "mp3", "mp4", "nistSphere", "webm"],
	document: ["pdf", "docx", "doc", "rtf", "txt", "pptx"],
	imagery: ["png", "bmp", "jp2k", "jpg", "nitf", "tiff", "webp"],
	tiledFormat: ["cog", "nitf", "pyramidalTiff", "tiff"],
	spreadsheet: ["xlsx", "csv"],
	video: ["mov", "mp4", "ts", "mkv", "webm"],
	email: ["eml"],
	model3d: ["las", "ply", "obj"],
	cad: ["step"],
	dicom: ["dcm"],
};

const schemaUnion = (kind: string, descriptor: Descriptor) =>
	kind === "model3d"
		? { type: kind, [kind]: { format: descriptor.format, modelType: "MESH" } }
		: { type: kind, [kind]: { format: descriptor.format } };

export const validInputFormats = (schema: Record<string, unknown> | undefined) => {
	const kind = schema?.type;
	if (typeof kind !== "string") return [];
	if (kind === "dicom") return [{ type: "dicom", dicom: {} }];
	if (!Object.hasOwn(tables, kind)) return [];
	const table = tables[kind];
	const target = (schema[kind] as { format?: { type?: string } } | undefined)?.format?.type;
	const names = kind === "tiledFormat" && target && Object.hasOwn(tiledFormatCompatibility, target)
		? [target, ...tiledFormatCompatibility[target]]
		: supported[kind] ?? [];
	return names
		.map((name) => table[name])
		.filter((descriptor) => descriptor !== undefined)
		.map((descriptor) => schemaUnion(kind, descriptor));
};

const extensionOf = (path: string) => {
	const match = path.toLowerCase().match(/\.([a-z0-9]+)$/);
	return match ? match[1] : undefined;
};

const byExtension: Record<string, { kind: string; name: string }> = {
	flac: { kind: "audio", name: "flac" },
	mp2: { kind: "audio", name: "mp2" },
	mp3: { kind: "audio", name: "mp3" },
	m4a: { kind: "audio", name: "mp4" },
	sph: { kind: "audio", name: "nistSphere" },
	opus: { kind: "audio", name: "ogg" },
	ogg: { kind: "audio", name: "ogg" },
	wav: { kind: "audio", name: "wav" },
	doc: { kind: "document", name: "doc" },
	docx: { kind: "document", name: "docx" },
	pdf: { kind: "document", name: "pdf" },
	pptx: { kind: "document", name: "pptx" },
	rtf: { kind: "document", name: "rtf" },
	txt: { kind: "document", name: "txt" },
	md: { kind: "document", name: "txt" },
	bmp: { kind: "imagery", name: "bmp" },
	jp2: { kind: "imagery", name: "jp2k" },
	jpg: { kind: "imagery", name: "jpg" },
	jpeg: { kind: "imagery", name: "jpg" },
	png: { kind: "imagery", name: "png" },
	gif: { kind: "imagery", name: "png" },
	nitf: { kind: "imagery", name: "nitf" },
	ntf: { kind: "imagery", name: "nitf" },
	tif: { kind: "imagery", name: "tiff" },
	tiff: { kind: "imagery", name: "tiff" },
	webp: { kind: "imagery", name: "webp" },
	xlsx: { kind: "spreadsheet", name: "xlsx" },
	csv: { kind: "spreadsheet", name: "csv" },
	mkv: { kind: "video", name: "mkv" },
	mov: { kind: "video", name: "mov" },
	mp4: { kind: "video", name: "mp4" },
	ts: { kind: "video", name: "ts" },
	webm: { kind: "video", name: "webm" },
	eml: { kind: "email", name: "eml" },
	las: { kind: "model3d", name: "las" },
	ply: { kind: "model3d", name: "ply" },
	obj: { kind: "model3d", name: "obj" },
	step: { kind: "cad", name: "step" },
	dcm: { kind: "dicom", name: "dcm" },
};

const byMimeType = (() => {
	const map = new Map<string, { kind: string; name: string }>();
	for (const [kind, table] of Object.entries(tables))
		for (const [name, descriptor] of Object.entries(table))
			for (const mimeType of descriptor.MIMETypes) {
				if (mimeType === "application/octet-stream" || mimeType === "text/plain") continue;
				if (!map.has(mimeType)) map.set(mimeType, { kind, name });
			}
	map.set("text/plain", { kind: "document", name: "txt" });
	map.set("application/dicom", { kind: "dicom", name: "dcm" });
	return map;
})();

export const inferFormat = (path: string, mimeType: string, bytes?: Uint8Array) => {
	const sniffed = bytes ? imageDimensions(bytes) : undefined;
	const extension = extensionOf(path);
	const fromExtension = extension ? byExtension[extension] : undefined;
	if (fromExtension) return fromExtension;
	const normalized = mimeType.split(";")[0].trim().toLowerCase();
	const fromMime = byMimeType.get(normalized) ?? byMimeType.get(mimeType.toLowerCase());
	if (fromMime) return fromMime;
	if (sniffed) return { kind: "imagery", name: "png" };
	return undefined;
};

export const inferSchema = (path: string, mimeType: string, bytes?: Uint8Array) => {
	const inferred = inferFormat(path, mimeType, bytes);
	if (!inferred) return { type: "untyped", untyped: {} };
	if (inferred.kind === "dicom") return { type: "dicom", dicom: {} };
	const descriptor = tables[inferred.kind]?.[inferred.name];
	if (!descriptor) return { type: "untyped", untyped: {} };
	return schemaUnion(inferred.kind, descriptor);
};

export const schemaName = (schema: Record<string, unknown>) => {
	const kind = schema.type as string;
	if (kind === "dicom") return "MediaSetSchema_Dicom";
	const names: Record<string, string> = {
		audio: "MediaSetSchema_Audio",
		document: "MediaSetSchema_Document",
		email: "MediaSetSchema_Email",
		imagery: "MediaSetSchema_Image",
		tiledFormat: "MediaSetSchema_TiledFormat",
		spreadsheet: "MediaSetSchema_Spreadsheet",
		video: "MediaSetSchema_Video",
		streamingVideo: "MediaSetSchema_StreamingVideo",
		multiModal: "MediaSetSchema_Multimodal",
		model3d: "MediaSetSchema_Model3d",
		cad: "MediaSetSchema_Cad",
	};
	return names[kind];
};

export const mimeTypeFor = (kind: string, name: string) =>
	tables[kind]?.[name]?.MIMETypes[0] ?? "application/octet-stream";

export const formatDescriptor = (kind: string, name: string) => tables[kind]?.[name];

const pdfPageCount = (bytes: Uint8Array) => {
	const text = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 4_000_000))).toString(
		"latin1",
	);
	const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map((match) => Number(match[1]));
	if (counts.length > 0) return Math.max(...counts);
	const pages = [...text.matchAll(/\/Type\s*\/Page[^s]/g)].length;
	return Math.max(1, pages);
};

const pdfInfo = (bytes: Uint8Array) => {
	const text = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 4_000_000))).toString(
		"latin1",
	);
	const field = (key: string) => {
		const match = text.match(new RegExp(`/${key}\\s*\\(([^)]*)\\)`));
		return match ? match[1] : undefined;
	};
	return { title: field("Title"), author: field("Author") };
};

const textPageCount = (bytes: Uint8Array) => {
	const decoded = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 2_000_000)));
	const breaks = decoded.split("\f").length;
	if (breaks > 1) return breaks;
	const lines = decoded.split("\n").length;
	return Math.max(1, Math.ceil(lines / 50));
};

export const mediaMetadata = (
	path: string,
	mimeType: string,
	bytes: Uint8Array,
): Record<string, unknown> => {
	const inferred = inferFormat(path, mimeType, bytes);
	const size = bytes.byteLength;
	if (!inferred) return { type: "untyped", untyped: { bytes: size } };
	const descriptor = tables[inferred.kind]?.[inferred.name];
	if (inferred.kind === "imagery") {
		const dimensions = imageDimensions(bytes);
		return {
			type: "imagery",
			imagery: {
				bytes: size,
				format: descriptor?.format,
				dimensions: dimensions ?? undefined,
				pages: 1,
			},
		};
	}
	if (inferred.kind === "tiledFormat") {
		const dimensions = imageDimensions(bytes);
		return {
			type: "tiledFormat",
			tiledFormat: {
				bytes: size,
				format: descriptor?.format,
				dimensions: dimensions ?? undefined,
			},
		};
	}
	if (inferred.kind === "document") {
		const isPdf = inferred.name === "pdf";
		const info = isPdf ? pdfInfo(bytes) : { title: undefined, author: undefined };
		return {
			type: "document",
			document: {
				bytes: size,
				format: descriptor?.format,
				pages: isPdf ? pdfPageCount(bytes) : textPageCount(bytes),
				title: info.title ?? path.split("/").pop() ?? path,
				author: info.author ?? null,
			},
		};
	}
	if (inferred.kind === "spreadsheet")
		return {
			type: "spreadsheet",
			spreadsheet: {
				bytes: size,
				format: descriptor?.format,
				title: path.split("/").pop() ?? path,
				author: null,
			},
		};
	if (inferred.kind === "video")
		return {
			type: "video",
			video: { bytes: size, format: descriptor?.format, specification: null },
		};
	if (inferred.kind === "audio")
		return { type: "audio", audio: { bytes: size, format: descriptor?.format } };
	if (inferred.kind === "email")
		return {
			type: "email",
			email: { bytes: size, format: descriptor?.format, attachmentCount: 0, attachments: [] },
		};
	if (inferred.kind === "model3d")
		return {
			type: "model3d",
			model3d: { bytes: size, format: descriptor?.format, modelType: "MESH" },
		};
	if (inferred.kind === "cad")
		return { type: "cad", cad: { bytes: size, format: descriptor?.format } };
	if (inferred.kind === "dicom") return { type: "dicom", dicom: { bytes: size } };
	return { type: "untyped", untyped: { bytes: size } };
};
