import { kvGet, kvWriter } from "../db";

export type Execution = {
	executionId: string;
	logicRid: string;
	functionId: string;
	versionId: string;
	userId?: string;
	callerRid?: string;
	executionStartTimestamp: string;
	executionEndTimestamp?: string;
	arguments: Record<string, any>;
	debugMessages: any[];
};

export const executions: Execution[] = [];

kvGet<Execution[]>("eddie", "logic-executions").then((data) => {
	if (data) {
		executions.push(...data);
	}
}).catch(err => console.error("Failed to load executions", err));

export const saveExecutions = kvWriter("eddie", "logic-executions", () => executions);

export const addExecution = (exec: Execution) => {
	executions.unshift(exec);
	saveExecutions();
};
