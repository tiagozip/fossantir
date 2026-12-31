import { existsSync } from "node:fs";

export const sandboxAvailable = () => Boolean(Bun.which("bwrap"));

export const sandboxed = (
	command: string[],
	options: { workdir: string; extraRoBinds?: string[] },
) => {
	const bwrap = Bun.which("bwrap");
	if (!bwrap) throw new Error("running code requires bubblewrap on Linux");
	const args = [bwrap, "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL"];
	for (const path of ["/usr", "/bin", "/lib", "/lib64", "/etc/alternatives", ...(options.extraRoBinds ?? [])])
		if (existsSync(path)) args.push("--ro-bind", path, path);
	args.push(
		"--proc",
		"/proc",
		"--dev",
		"/dev",
		"--tmpfs",
		"/tmp",
		"--bind",
		options.workdir,
		"/workspace",
		"--chdir",
		"/workspace",
		"--",
		...command,
	);
	return args;
};

export const sandboxEnv = (extra: Record<string, string> = {}) => ({
	PATH: "/usr/bin:/bin",
	HOME: "/workspace",
	LANG: "C.UTF-8",
	PYTHONDONTWRITEBYTECODE: "1",
	...extra,
});
