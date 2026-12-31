import { countUnhandledRejection, logLine } from "./ops";

export const installProcessGuards = () => {
	process.on("unhandledRejection", (reason) => {
		countUnhandledRejection();
		logLine("error", "unhandled rejection", {
			error: reason instanceof Error ? reason.stack : String(reason),
		});
	});
	process.on("uncaughtException", (error) => {
		logLine("error", "uncaught exception", {
			error: error.stack ?? String(error),
		});
		process.exit(1);
	});
};
