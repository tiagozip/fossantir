import net from "node:net";
import tls from "node:tls";

export type Mail = { to: string; subject: string; text: string };

type SmtpConfig = {
	host: string;
	port: number;
	secure: boolean;
	user: string;
	pass: string;
	from: string;
};

export const smtpConfig = (
	env: Record<string, string | undefined> = process.env,
): SmtpConfig | undefined => {
	const raw = env.FOSSANTIR_SMTP_URL;
	if (!raw) return undefined;
	const url = new URL(raw);
	const secure = url.protocol === "smtps:";
	return {
		host: url.hostname,
		port: Number(url.port) || (secure ? 465 : 25),
		secure,
		user: decodeURIComponent(url.username),
		pass: decodeURIComponent(url.password),
		from: env.FOSSANTIR_SMTP_FROM || "fossantir@localhost",
	};
};

const clean = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

const message = (config: SmtpConfig, mail: Mail) =>
	[
		`From: ${clean(config.from)}`,
		`To: ${clean(mail.to)}`,
		`Subject: =?UTF-8?B?${Buffer.from(mail.subject).toString("base64")}?=`,
		`Date: ${new Date().toUTCString()}`,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=utf-8",
		"Content-Transfer-Encoding: base64",
		"",
		(
			Buffer.from(mail.text)
				.toString("base64")
				.match(/.{1,76}/g) ?? []
		).join("\r\n"),
	].join("\r\n");

const exchange = (config: SmtpConfig, mail: Mail) =>
	new Promise<void>((resolve, reject) => {
		const socket = config.secure
			? tls.connect({ host: config.host, port: config.port })
			: net.connect({ host: config.host, port: config.port });
		let buffer = "";
		let step = 0;
		const finish = (error?: Error) => {
			socket.destroy();
			if (error) reject(error);
			else resolve();
		};
		const auth = config.user
			? [
					`AUTH PLAIN ${Buffer.from(`\0${config.user}\0${config.pass}`).toString("base64")}`,
				]
			: [];
		const commands = [
			"EHLO fossantir",
			...auth,
			`MAIL FROM:<${clean(config.from).replace(/^.*<|>.*$/g, "")}>`,
			`RCPT TO:<${clean(mail.to)}>`,
			"DATA",
			`${message(config, mail).replace(/^\./gm, "..")}\r\n.`,
			"QUIT",
		];
		const expected = [
			220,
			250,
			...auth.map(() => 235),
			250,
			250,
			354,
			250,
			221,
		];
		socket.setTimeout(15000, () => finish(new Error("smtp timeout")));
		socket.on("error", finish);
		socket.on("close", () => {
			if (step < expected.length) finish(new Error("smtp connection closed"));
		});
		socket.on("data", (chunk) => {
			buffer += chunk.toString();
			for (;;) {
				const end = buffer.search(/^\d{3} .*\r?\n/m);
				if (end < 0) return;
				const lineEnd = buffer.indexOf("\n", end) + 1;
				const reply = buffer.slice(end, lineEnd);
				buffer = buffer.slice(lineEnd);
				const code = Number(reply.slice(0, 3));
				if (code !== expected[step])
					return finish(new Error(`smtp ${code}: ${reply.trim()}`));
				step += 1;
				if (step === expected.length) return finish();
				socket.write(`${commands[step - 1]}\r\n`);
			}
		});
	});

export const sendMail = async (mail: Mail) => {
	const config = smtpConfig();
	if (!config || !mail.to) return false;
	try {
		await exchange(config, mail);
		return true;
	} catch (error) {
		console.error("[mail] send failed", error);
		return false;
	}
};
