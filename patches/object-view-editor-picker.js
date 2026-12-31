(() => {
	const ROOT = "/workspace/object-view-editor/";
	const API = "/ontology-metadata/api/ontology/ontology/loadAllObjectTypes";
	const MARK = "fsn-ove-picker";

	const style = document.createElement("style");
	style.textContent = `
    .${MARK} { padding: 32px; max-width: 720px; margin: 0 auto; width: 100%; box-sizing: border-box; }
    .${MARK} h2 { margin: 0 0 4px; }
    .${MARK} p { margin: 0 0 16px; }
    .${MARK} ul { list-style: none; margin: 12px 0 0; padding: 0; }
    .${MARK} li a { display: flex; gap: 12px; align-items: baseline; padding: 8px 10px; border-radius: 3px; text-decoration: none; color: inherit; }
    .${MARK} li a:hover { background: rgb(143 153 168 / 0.15); }
    .${MARK} li small { opacity: 0.65; }
  `;
	document.head.append(style);

	const load = async () => {
		const response = await fetch(API, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		const { objectTypes = [] } = await response.json();
		return objectTypes
			.map(({ objectType }) => objectType)
			.filter((type) => type.displayMetadata.visibility !== "HIDDEN")
			.map((type) => ({
				id: type.apiName,
				name: type.displayMetadata.displayName,
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
	};

	const render = (host, types) => {
		const box = document.createElement("div");
		box.className = `${MARK} bp6-running-text`;
		box.innerHTML =
			'<h2 class="bp6-heading">Choose an object type</h2><p class="bp6-text-muted">Select the object type whose object view you want to edit.</p><div class="bp6-input-group"><input class="bp6-input" type="search" placeholder="Filter object types" aria-label="Filter object types"></div><ul></ul>';
		const list = box.querySelector("ul");
		const input = box.querySelector("input");
		const draw = () => {
			const term = input.value.trim().toLowerCase();
			list.replaceChildren(
				...types
					.filter(
						(type) =>
							type.name.toLowerCase().includes(term) ||
							type.id.toLowerCase().includes(term),
					)
					.map((type) => {
						const item = document.createElement("li");
						const link = document.createElement("a");
						link.href = `${ROOT}${encodeURIComponent(type.id)}`;
						const name = document.createElement("span");
						name.textContent = type.name;
						const id = document.createElement("small");
						id.textContent = type.id;
						link.append(name, id);
						item.append(link);
						return item;
					}),
			);
		};
		input.addEventListener("input", draw);
		draw();
		for (const child of host.children) child.style.display = "none";
		host.append(box);
	};

	let started = false;
	const attempt = async () => {
		if (started || window.location.pathname !== ROOT) return;
		const host = document.querySelector('[class*="object-view-editor__error-page"]');
		if (!host) return;
		started = true;
		observer.disconnect();
		render(host, await load());
	};
	const observer = new MutationObserver(attempt);
	observer.observe(document.documentElement, { childList: true, subtree: true });
	attempt();
})();
