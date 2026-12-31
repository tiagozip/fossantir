import { assertAccess, authorize, READ, WRITE } from "./access";
import { streamByView } from "./streams";

export const assertViewAccess = async (
	viewRid: string,
	operation: string = READ,
) => {
	const stream = streamByView(viewRid);
	if (stream) await assertAccess(stream.datasetRid, operation);
	return stream;
};

export const authorizeView = async (
	viewRid: string,
	operation: string = READ,
) => {
	const stream = streamByView(viewRid);
	return stream ? authorize(stream.datasetRid, operation) : undefined;
};

export { READ, WRITE };
