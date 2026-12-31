import { kvGet, kvSet, pg, transaction } from "../db";
import { org } from "./store";
import { enrollmentRid } from "./workspace-settings-store";

export type OrganizationHosts = { primaryHost: string; additionalHosts: string[] };
export type Enrollment = {
	rid: string;
	enrollmentRid: string;
	name: string;
	organizations: string[];
	hosts: string[];
	defaultHost: string;
	organizationHosts: Record<string, OrganizationHosts>;
	defaultOrganization: string | null;
	palantirSupportOrganization: string | null;
	palantirSupportOrganizationRid: string | null;
	creationStatus: string;
	creationTime: string;
	createdAt: string;
	markedForDeletion: boolean;
	deletionContextRid: string | null;
	creationSettings: Record<string, unknown>;
	customerDataAllowed: boolean;
	restrictions: Record<string, unknown>;
};
export type EnrollmentState = { enrollments: Record<string, Enrollment> };
const namespace = "control-panel";
const key = "enrollment-management";
const initial = (): EnrollmentState => {
	const time = "2026-11-01T09:00:00.000Z";
	return { enrollments: { [enrollmentRid]: {
		rid: enrollmentRid, enrollmentRid, name: "fossantir", organizations: [org.rid],
		hosts: ["localhost"], defaultHost: "localhost", defaultOrganization: org.rid,
		organizationHosts: { [org.rid]: { primaryHost: "localhost", additionalHosts: [] } },
		palantirSupportOrganization: null, palantirSupportOrganizationRid: null,
		creationStatus: "CREATED", creationTime: time, createdAt: time,
		markedForDeletion: false, deletionContextRid: null,
		creationSettings: { name: "fossantir", host: "localhost", hosts: ["localhost"], platformBootstrap: { foundry: {} } },
		customerDataAllowed: true,
		restrictions: { applicationRestrictions: { type: "noRestrictions", noRestrictions: {} }, extensionRestrictions: { type: "noRestrictions", noRestrictions: {} } },
	} } };
};
export const readEnrollments = async () => (await kvGet<EnrollmentState>(namespace, key)) ?? initial();
class EnrollmentEditRejected extends Error {
	constructor(readonly response: Response) { super("enrollment edit rejected"); }
}
export const editEnrollments = async <T>(run: (state: EnrollmentState) => Promise<T>): Promise<T> => {
	try {
		return await transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}/${key}`}))`;
			const state = await readEnrollments();
			const result = await run(state);
			if (result instanceof Response && !result.ok) throw new EnrollmentEditRejected(result);
			if (result !== undefined) await kvSet(namespace, key, state);
			return result;
		});
	} catch (error) {
		if (error instanceof EnrollmentEditRejected) return error.response as T;
		throw error;
	}
};
export const enrollmentExists = async (rid: string) => Boolean((await readEnrollments()).enrollments[rid]);
