import { createServer, type Socket } from "node:net";

type Value = string | number | null;
type Column = { name: string; type: "bigint" | "nvarchar" };

const packet = (type: number, body: Buffer) => {
	const head = Buffer.alloc(8);
	head[0] = type;
	head[1] = 1;
	head.writeUInt16BE(body.length + 8, 2);
	head[6] = 1;
	return Buffer.concat([head, body]);
};

const done = () => {
	const out = Buffer.alloc(13);
	out[0] = 0xfd;
	return out;
};

const login = () => {
	const ack = Buffer.alloc(4);
	ack[0] = 0xad;
	ack.writeUInt16LE(1, 1);
	return Buffer.concat([ack, done()]);
};

const prelogin = () => Buffer.from([1, 0, 6, 0, 1, 0xff, 2]);

const bvarchar = (value: string) => Buffer.concat([Buffer.from([value.length]), Buffer.from(value, "utf16le")]);

const metadata = (columns: Column[]) => {
	const head = Buffer.alloc(3);
	head[0] = 0x81;
	head.writeUInt16LE(columns.length, 1);
	const fields = columns.map((column) => {
		const common = Buffer.alloc(7);
		if (column.type === "bigint") {
			common[6] = 0x26;
			return Buffer.concat([common, Buffer.from([8]), bvarchar(column.name)]);
		}
		common[6] = 0xe7;
		const size = Buffer.alloc(7);
		size.writeUInt16LE(8000, 0);
		return Buffer.concat([common, size, bvarchar(column.name)]);
	});
	return Buffer.concat([head, ...fields]);
};

const row = (columns: Column[], values: Value[]) => {
	const encoded = columns.map((column, index) => {
		const value = values[index];
		if (column.type === "bigint") {
			if (value === null) return Buffer.from([0]);
			const out = Buffer.alloc(9);
			out[0] = 8;
			out.writeBigInt64LE(BigInt(value as number), 1);
			return out;
		}
		if (value === null) return Buffer.from([0xff, 0xff]);
		const body = Buffer.from(String(value), "utf16le");
		const length = Buffer.alloc(2);
		length.writeUInt16LE(body.length);
		return Buffer.concat([length, body]);
	});
	return Buffer.concat([Buffer.from([0xd1]), ...encoded]);
};

const result = (columns: Column[], rows: Value[][]) =>
	Buffer.concat([metadata(columns), ...rows.map((values) => row(columns, values)), done()]);

export const fakeMssql = async (initial: Array<{ id: number; name: string }>) => {
	const orders = [...initial];
	const sockets = new Set<Socket>();
	const server = createServer((socket) => {
		sockets.add(socket);
		let input = Buffer.alloc(0);
		socket.on("close", () => sockets.delete(socket));
		socket.on("data", (chunk) => {
			input = Buffer.concat([input, chunk]);
			while (input.length >= 8) {
				const length = input.readUInt16BE(2);
				if (input.length < length) return;
				const type = input[0];
				const body = input.subarray(8, length);
				input = input.subarray(length);
				if (type === 0x12) socket.write(packet(0x04, prelogin()));
				else if (type === 0x10) socket.write(packet(0x04, login()));
				else if (type === 0x01) {
					const sql = body.subarray(22).toString("utf16le");
					if (/information_schema\.tables/i.test(sql)) {
						socket.write(packet(0x04, result(
							[{ name: "table_schema", type: "nvarchar" }, { name: "table_name", type: "nvarchar" }, { name: "table_type", type: "nvarchar" }],
							[["dbo", "family_orders", "BASE TABLE"]],
						)));
					} else if (/information_schema\.columns/i.test(sql)) {
						socket.write(packet(0x04, result(
							[{ name: "column_name", type: "nvarchar" }, { name: "data_type", type: "nvarchar" }, { name: "is_nullable", type: "nvarchar" }],
							[["id", "bigint", "NO"], ["name", "nvarchar", "NO"]],
						)));
					} else if (/from \[dbo\]\.\[family_orders\]/i.test(sql)) {
						const watermark = Number(sql.match(/\[id\] > (\d+)/i)?.[1] ?? -Infinity);
						const rows = orders.filter((item) => item.id > watermark).sort((a, b) => a.id - b.id);
						socket.write(packet(0x04, result(
							[{ name: "id", type: "bigint" }, { name: "name", type: "nvarchar" }],
							rows.map((item) => [item.id, item.name]),
						)));
					} else socket.write(packet(0x04, result([{ name: "ok", type: "bigint" }], [[1]])));
				}
			}
		});
	});
	server.listen(0, "127.0.0.1");
	await new Promise<void>((resolve, reject) => {
		server.once("listening", resolve);
		server.once("error", reject);
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("fake sql server did not listen");
	return {
		port: address.port,
		insert: (value: { id: number; name: string }) => orders.push(value),
		stop: () => {
			for (const socket of sockets) socket.destroy();
			server.close();
		},
	};
};
