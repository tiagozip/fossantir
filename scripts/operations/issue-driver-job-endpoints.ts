const endpoints: Record<string, string> = {
	IssueRulesServiceV2: "issuesApi",
	IssueTemplatesService: "issuesApi",
	JdbcDriverService: "magritteCoordinatorApi",
	JobSearchV3Service: "jobTrackerApi",
	JobService: "tablesApi",
};

export const issueDriverJobEndpoint = (service: string) => endpoints[service];
