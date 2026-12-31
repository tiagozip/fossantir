import { migrate, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/transactions";
const paths = new Set(["/create-dry-run", "/get-dry-run-edits", "/post-edits", "/privileged-start-transaction", "/privileged-commit-transaction"]);
const invalid = (message: string) => invalidArgument("Default:InvalidArgument", { message });

export default {
	name: "ontology-transactions",
	prefix,
	handle: async (ctx) => {
		const rest = ctx.path.slice(prefix.length);
		if (ctx.method !== "POST" || !paths.has(rest)) return undefined;
		await migrate();
		const input = await ctx.body();
		const caller = currentUser();
		if (rest.startsWith("/privileged-") && !caller.isAdmin) return permissionDenied();
		if (rest === "/create-dry-run" || rest === "/privileged-start-transaction") {
			const id = `ri.ontology.main.transaction.${crypto.randomUUID()}`;
			const user = rest === "/privileged-start-transaction" ? ctx.req.headers.get("On-Behalf-Of") ?? caller.id : caller.id;
			await pg`insert into ontology_transactions (transaction_id, created_by, dry_run, status) values (${id}, ${user}, ${rest === "/create-dry-run"}, 'OPEN')`;
			return json({ transactionId: id });
		}
		if (typeof input?.transactionId !== "string") return invalid("transactionId is required");
		return transaction(async () => {
			const [row] = await pg`select * from ontology_transactions where transaction_id = ${input.transactionId} for update`;
			if (!row) return resourceNotFound("Default:NotFound", { transactionId: input.transactionId });
			if (!caller.isAdmin && row.created_by !== caller.id) return permissionDenied();
			if (rest === "/get-dry-run-edits") {
				if (!row.dry_run) return invalid("transaction is not a dry run");
				return json({ edits: row.edits });
			}
			if (rest === "/post-edits") {
				if (row.status !== "OPEN") return conflict("Default:Conflict", { transactionId: input.transactionId });
				if (!Array.isArray(input.edits)) return invalid("edits must be an array");
				const edits = [...row.edits, ...input.edits];
				await pg`update ontology_transactions set edits = ${edits as object} where transaction_id = ${input.transactionId}`;
				return json({ editsCount: edits.length });
			}
			if (row.dry_run) return invalid("dry runs cannot be committed");
			await pg`update ontology_transactions set status = 'COMMITTED', committed_at = coalesce(committed_at, now()) where transaction_id = ${input.transactionId}`;
			return json({ transactionId: input.transactionId, status: "COMMITTED", editsCount: row.edits.length });
		});
	},
} satisfies Service;
