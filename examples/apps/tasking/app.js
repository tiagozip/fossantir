const ontology = "/api/v2/ontologies/default";
const statuses = ["todo", "in_progress", "done"];
const labels = { todo: "To do", in_progress: "In progress", done: "Done" };
const $ = (selector) => document.querySelector(selector);
const state = { tasks: [], open: null };

const call = async (method, path, body) => {
	const response = await fetch(path, {
		method,
		credentials: "same-origin",
		headers: body ? { "content-type": "application/json" } : {},
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await response.json().catch(() => ({}));
	if (!response.ok)
		throw new Error(
			data.parameters?.problems?.join(", ") ?? data.errorName ?? `${response.status}`,
		);
	return data;
};

const apply = (action, parameters) =>
	call("POST", `${ontology}/actions/${action}/apply`, {
		parameters,
		options: { returnEdits: "ALL" },
	});

const search = async (type, where) =>
	(
		await call("POST", `${ontology}/objects/${type}/search`, {
			where,
			pageSize: 1000,
		})
	).data ?? [];

const report = (error) => {
	$("#error").textContent = error ? String(error.message ?? error) : "";
};

const node = (tag, text, className) => {
	const element = document.createElement(tag);
	if (text !== undefined) element.textContent = text;
	if (className) element.className = className;
	return element;
};

const renderBoard = () => {
	for (const status of statuses) {
		const list = $(`#board [data-status="${status}"] ul`);
		list.replaceChildren(
			...state.tasks
				.filter((task) => (statuses.includes(task.status) ? task.status : "todo") === status)
				.map((task) => {
					const item = node("li");
					item.dataset.id = task.task_id;
					item.append(node("div", task.title));
					const linked = task.linked_type && task.linked_key ? ` · ${task.linked_type} ${task.linked_key}` : "";
					item.append(node("div", `${task.assignee || "unassigned"}${linked}`, "meta"));
					item.addEventListener("click", () => openTask(task.task_id));
					return item;
				}),
		);
	}
};

const load = async () => {
	state.tasks = await search("tasks", undefined);
	state.tasks.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
	renderBoard();
};

const loadComments = async (id) => {
	const comments = await search("task_comments", { type: "eq", field: "task_id", value: id });
	comments.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
	$("#comments").replaceChildren(
		...comments.map((comment) => {
			const item = node("li");
			item.append(node("div", comment.body));
			item.append(node("div", `${comment.author || "anonymous"} · ${comment.created_at}`, "meta"));
			return item;
		}),
	);
};

const loadAudit = async (id) => {
	const log = await call("POST", "/actions/api/actions/log/object/batch", {
		objects: [{ objectTypeId: "tasks", primaryKey: { task_id: id } }],
	});
	$("#audit").replaceChildren(
		...log.values.map(({ action }) => {
			const item = node("li");
			const kind = action.actionTypeRid.split(".").pop();
			const changes = Object.entries(action.parameters.parameters)
				.filter(([key]) => key !== "objectRid")
				.map(([key, value]) => `${key}=${value}`)
				.join(", ");
			item.append(node("div", `${kind}${changes ? `: ${changes}` : ""}`));
			item.append(node("div", `${action.actionAttribution.createdBy} · ${action.actionAttribution.createdAt}`, "meta"));
			return item;
		}),
	);
};

const loadLinked = async (task) => {
	if (!task.linked_type || !task.linked_key) {
		$("#detail-linked").textContent = "none";
		return;
	}
	const object = await call(
		"GET",
		`${ontology}/objects/${encodeURIComponent(task.linked_type)}/${encodeURIComponent(task.linked_key)}`,
	).catch((error) => ({ error: error.message }));
	$("#detail-linked").textContent = JSON.stringify(object, null, 2);
};

const openTask = async (id) => {
	const task = state.tasks.find((candidate) => candidate.task_id === id);
	if (!task) return;
	state.open = id;
	$("#detail").hidden = false;
	$("#detail-title").textContent = `${task.task_id} ${task.title}`;
	$("#detail-description").textContent = task.description || "";
	$("#detail-status").value = statuses.includes(task.status) ? task.status : "todo";
	$("#detail-assignee").value = task.assignee || "";
	await Promise.all([loadLinked(task), loadComments(id), loadAudit(id)]).catch(report);
};

$("#create").addEventListener("submit", async (event) => {
	event.preventDefault();
	const form = new FormData(event.target);
	const values = Object.fromEntries([...form].map(([key, value]) => [key, String(value).trim()]));
	const linked = values.linked_key ? values : { ...values, linked_type: "" };
	try {
		await apply("create-tasks", {
			...linked,
			task_id: `T-${Date.now().toString(36)}`,
			status: "todo",
			created_at: new Date().toISOString(),
		});
		event.target.reset();
		report();
		await load();
	} catch (error) {
		report(error);
	}
});

$("#save").addEventListener("click", async () => {
	try {
		await apply("modify-tasks", {
			objectRid: state.open,
			status: $("#detail-status").value,
			assignee: $("#detail-assignee").value.trim(),
		});
		report();
		await load();
		await openTask(state.open);
	} catch (error) {
		report(error);
	}
});

$("#comment").addEventListener("submit", async (event) => {
	event.preventDefault();
	const body = new FormData(event.target).get("body");
	try {
		await apply("create-task_comments", {
			comment_id: `C-${Date.now().toString(36)}`,
			task_id: state.open,
			author: "me",
			body,
			created_at: new Date().toISOString(),
		});
		event.target.reset();
		report();
		await loadComments(state.open);
	} catch (error) {
		report(error);
	}
});

$("#close").addEventListener("click", () => {
	$("#detail").hidden = true;
	state.open = null;
});

for (const status of statuses) $(`#board [data-status="${status}"] h2`).textContent = labels[status];

load().catch(report);
