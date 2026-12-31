export type FtpFile = { body: string; modify: string };
export type FtpServer = {
	port: number;
	files: Map<string, FtpFile>;
	commands: string[];
	stop: () => void;
};

type Session = {
	user?: string;
	authed: boolean;
	data?: { port: number; connection: Promise<{ write: (d: string) => void; end: () => void }>; stop: () => void };
	buffer: string;
};

export const fakeFtp = (
	files: Map<string, FtpFile>,
	opts: { user?: string; password?: string; mlsd?: boolean } = {},
): FtpServer => {
	const commands: string[] = [];
	const mlsd = opts.mlsd ?? true;
	const stops: Array<() => void> = [];

	const entriesOf = (dir: string) => {
		const prefix = dir === "" || dir === "/" ? "" : `${dir.replace(/^\//, "").replace(/\/$/, "")}/`;
		const seen = new Set<string>();
		const out: Array<{ name: string; dir: boolean; file?: FtpFile }> = [];
		for (const [path, file] of files) {
			if (!path.startsWith(prefix)) continue;
			const rest = path.slice(prefix.length);
			const slash = rest.indexOf("/");
			if (slash >= 0) {
				const name = rest.slice(0, slash);
				if (!seen.has(name)) {
					seen.add(name);
					out.push({ name, dir: true });
				}
			} else out.push({ name: rest, dir: false, file });
		}
		return out;
	};

	const server = Bun.listen<Session>({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open: (socket) => {
				socket.data = { authed: false, buffer: "" };
				socket.write("220 fake ftp ready\r\n");
			},
			data: async (socket, chunk) => {
				const session = socket.data;
				session.buffer += Buffer.from(chunk).toString();
				let index = session.buffer.indexOf("\r\n");
				while (index >= 0) {
					const line = session.buffer.slice(0, index);
					session.buffer = session.buffer.slice(index + 2);
					index = session.buffer.indexOf("\r\n");
					commands.push(line);
					const space = line.indexOf(" ");
					const verb = (space < 0 ? line : line.slice(0, space)).toUpperCase();
					const arg = space < 0 ? "" : line.slice(space + 1);
					const reply = (s: string) => socket.write(`${s}\r\n`);
					if (verb === "USER") {
						session.user = arg;
						reply(opts.user ? "331 password please" : "230 ok");
						session.authed = !opts.user;
					} else if (verb === "PASS") {
						if (session.user === opts.user && arg === opts.password) {
							session.authed = true;
							reply("230 logged in");
						} else reply("530 login incorrect");
					} else if (!session.authed) reply("530 not logged in");
					else if (verb === "TYPE") reply("200 type set");
					else if (verb === "PASV") {
						let resolveConn: (c: { write: (d: string) => void; end: () => void }) => void = () => undefined;
						const connection = new Promise<{ write: (d: string) => void; end: () => void }>((r) => {
							resolveConn = r;
						});
						const listener = Bun.listen({
							hostname: "127.0.0.1",
							port: 0,
							socket: {
								open: (s) => resolveConn({ write: (d) => s.write(d), end: () => s.end() }),
								data() {},
							},
						});
						stops.push(() => listener.stop(true));
						session.data = { port: listener.port, connection, stop: () => listener.stop(true) };
						reply(`227 Entering Passive Mode (127,0,0,1,${listener.port >> 8},${listener.port & 255})`);
					} else if (verb === "MLSD" || verb === "LIST") {
						if (verb === "MLSD" && !mlsd) {
							reply("500 MLSD not understood");
							continue;
						}
						const list = entriesOf(arg);
						reply("150 opening data connection");
						const conn = await session.data?.connection;
						const body = list
							.map((e) =>
								verb === "MLSD"
									? e.dir
										? `type=dir;modify=20260101000000; ${e.name}`
										: `type=file;size=${e.file?.body.length};modify=${e.file?.modify}; ${e.name}`
									: e.dir
										? `drwxr-xr-x 2 u g 4096 Jan 01 10:00 ${e.name}`
										: `-rw-r--r-- 1 u g ${e.file?.body.length} Jan 01 10:00 ${e.name}`,
							)
							.join("\r\n");
						conn?.write(body ? `${body}\r\n` : "");
						conn?.end();
						session.data?.stop();
						reply("226 transfer complete");
					} else if (verb === "SIZE") {
						const f = files.get(arg.replace(/^\//, ""));
						reply(f ? `213 ${f.body.length}` : "550 not a file");
					} else if (verb === "RETR") {
						const f = files.get(arg.replace(/^\//, ""));
						if (!f) {
							reply("550 no such file");
							continue;
						}
						reply("150 sending");
						const conn = await session.data?.connection;
						conn?.write(f.body);
						conn?.end();
						session.data?.stop();
						reply("226 done");
					} else if (verb === "QUIT") {
						reply("221 bye");
						socket.end();
					} else reply("502 not implemented");
				}
			},
		},
	});
	return {
		port: server.port,
		files,
		commands,
		stop: () => {
			server.stop(true);
			for (const stop of stops) stop();
		},
	};
};
