export const worksheetStalenessEndpoint = (service: string, path: string) => {
	if (service === "SqlWorksheetService") return "foundrySqlServerApi";
	if (service === "StalenessCheckerService") return "build2Api";
	if (service === "StalenessService" && path === "/workbooks/{workbookRid}/branches/{branch}/get-staleness") return "vectorApi";
	return undefined;
};
