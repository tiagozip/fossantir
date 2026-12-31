import { currentUser } from "../lib/current-user";
import { pg } from "../db";
import { type Ctx, json, type Service } from "../router";

const prefix = "/multipass-eula-user-manager/api/auth";

type AgreementRow = {
	id: string;
	title: string;
	content: string;
	version: string;
	accepted_at: string | null;
};

const notFound = () =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "EulaManagerService:ResourceNotFound",
		},
		{ status: 404 },
	);

const toAgreement = (row: AgreementRow) => ({
	rid: row.id,
	id: row.id,
	title: row.title,
	content: row.content,
	version: row.version,
	accepted: Boolean(row.accepted_at),
	acceptedAt: row.accepted_at,
});

const listAgreements = async () => {
	const rows = (await pg`
		select a.id, a.title, a.content, a.version, e.accepted_at
		from eula_agreements a
		left join eula_acceptances e on e.agreement_id = a.id and e.user_id = ${currentUser().id}
		where a.active
		order by a.created_at, a.id
	`) as AgreementRow[];
	return rows.map(toAgreement);
};

export default {
	name: "eulamanager",
	prefix,
	async handle({ path, method, body }: Ctx) {
		const rest = path.slice(prefix.length);
		if ((rest === "" || rest === "/") && method === "GET") {
			const values = await listAgreements();
			return json({ values, nextPageToken: null });
		}

		const accept = rest.match(/^\/agreements\/([^/]+)\/accept\/?$/);
		if (accept && method === "POST") {
			const agreementId = decodeURIComponent(accept[1]);
			const [agreement] = (await pg`
				select id, version from eula_agreements where id = ${agreementId} and active
			`) as { id: string; version: string }[];
			if (!agreement) return notFound();
			await body();
			const [row] = (await pg`
				insert into eula_acceptances (agreement_id, user_id, version)
				values (${agreement.id}, ${currentUser().id}, ${agreement.version})
				on conflict (agreement_id, user_id) do update set
					accepted_at = now(),
					version = excluded.version
				returning accepted_at
			`) as { accepted_at: string }[];
			return json({ agreementId: agreement.id, version: agreement.version, acceptedAt: row.accepted_at });
		}

		return notFound();
	},
} satisfies Service;
