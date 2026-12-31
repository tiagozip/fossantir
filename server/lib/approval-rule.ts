type RuleWrapper = { rule?: ApprovalRule };

export type ApprovalRule = { type?: string } & {
	and?: { rules?: RuleWrapper[] };
	or?: { rules?: RuleWrapper[] };
	user?: { ids?: string[] };
	group?: { ids?: string[] };
};

type EvaluatedRule = { rule: ApprovalRule; satisfied: boolean };
type Votes = { author?: string; approvers: string[]; groupMembers: Record<string, string[]> };

export const approvalGroups = (rule: ApprovalRule | undefined): string[] => {
	if (rule?.type === "group") return rule.group?.ids ?? [];
	const nested = rule?.type === "and" ? rule.and?.rules : rule?.type === "or" ? rule.or?.rules : undefined;
	return [...new Set((nested ?? []).flatMap((item) => approvalGroups(item.rule)))];
};

export const evaluateApproval = (rule: ApprovalRule, votes: Votes): EvaluatedRule => {
	const has = (ids: string[] = []) => ids.some((id) => votes.approvers.includes(id));
	if (rule.type === "alwaysTrue") return { rule, satisfied: true };
	if (rule.type === "notAuthor") return { rule, satisfied: votes.approvers.some((id) => id !== votes.author) };
	if (rule.type === "user") return { rule, satisfied: has(rule.user?.ids) };
	if (rule.type === "group") return { rule, satisfied: (rule.group?.ids ?? []).some((id) => has(votes.groupMembers[id])) };
	if (rule.type === "and") {
		const children = rule.and?.rules ?? [];
		const counted = children.some((child) => child.rule?.type === "notAuthor")
			? { ...votes, approvers: votes.approvers.filter((id) => id !== votes.author) }
			: votes;
		const rules = children.map((child) => evaluateApproval(child.rule ?? {}, counted));
		return { rule: { ...rule, and: { ...rule.and, rules } }, satisfied: rules.every((child) => child.satisfied) };
	}
	if (rule.type === "or") {
		const rules = (rule.or?.rules ?? []).map((child) => evaluateApproval(child.rule ?? {}, votes));
		return { rule: { ...rule, or: { ...rule.or, rules } }, satisfied: rules.some((child) => child.satisfied) };
	}
	return { rule, satisfied: false };
};
