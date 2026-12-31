const api = "/api/v2/ontologies/fossantir";
const rows = document.querySelector("#rows");
const status = document.querySelector("#status");
const filters = document.querySelector("#filters");

const call = async (path, body) => {
	const res = await fetch(`${api}${path}`, {
		method: body ? "POST" : "GET",
		headers: body ? { "content-type": "application/json" } : {},
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await res.json();
	if (!res.ok) throw new Error(data.errorName ?? `request failed with ${res.status}`);
	return data;
};

const whereClause = () => {
	const form = new FormData(filters);
	const origin = String(form.get("origin") ?? "").trim().toUpperCase();
	const minDelay = String(form.get("minDelay") ?? "").trim();
	const clauses = [
		origin && { type: "eq", field: "origin", value: origin },
		minDelay && { type: "gte", field: "delay_min", value: Number(minDelay) },
	].filter(Boolean);
	if (!clauses.length) return undefined;
	return clauses.length === 1 ? clauses[0] : { type: "and", value: clauses };
};

const cell = (text) => {
	const td = document.createElement("td");
	td.textContent = text;
	return td;
};

const showError = (prefix) => (error) => {
	status.textContent = `${prefix}: ${error.message}`;
};

const load = async () => {
	const where = whereClause();
	const { data, totalCount } = await call("/objects/flights/search", {
		...(where && { where }),
		orderBy: { fields: [{ field: "delay_min", direction: "desc" }] },
		pageSize: 100,
	});
	rows.replaceChildren(
		...data.map((flight) => {
			const tr = document.createElement("tr");
			tr.dataset.flight = flight.flight_id;
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = "Add 15 min delay";
			button.addEventListener("click", () => addDelay(flight));
			const action = document.createElement("td");
			action.append(button);
			tr.append(
				cell(flight.flight_id),
				cell(flight.origin),
				cell(flight.dest),
				cell(flight.date),
				cell(`${flight.delay_min ?? 0} min`),
				action,
			);
			return tr;
		}),
	);
	status.textContent = data.length
		? `${totalCount} flights`
		: "No flights match these filters. Clear them to see every flight.";
};

const addDelay = async (flight) => {
	const delay = (flight.delay_min ?? 0) + 15;
	status.textContent = `Adding 15 minutes to flight ${flight.flight_id}`;
	try {
		await call("/actions/modify-flights/apply", {
			parameters: { objectRid: flight.__primaryKey, delay_min: delay },
		});
		await load();
		status.textContent = `Flight ${flight.flight_id} is now ${delay} minutes late`;
	} catch (error) {
		showError(`Could not update flight ${flight.flight_id}`)(error);
	}
};

filters.addEventListener("submit", (event) => {
	event.preventDefault();
	load().catch(showError("Could not load flights"));
});

load().catch(showError("Could not load flights"));
