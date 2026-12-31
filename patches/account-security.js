(() => {
	const MARK = "fossantirSecurity";
	const isSignOut = (node) =>
		/^(sign|log)\s?out$/i.test(node.textContent?.trim() ?? "");

	const inject = () => {
		for (const item of document.querySelectorAll(".bp6-menu-item")) {
			if (!isSignOut(item)) continue;
			const row = item.closest("li") ?? item;
			const menu = row.parentElement;
			if (!menu || menu.querySelector("[data-fossantir-security]"))
				continue;
			const clone = row.cloneNode(true);
			clone.dataset[MARK] = "1";
			const link = clone.matches(".bp6-menu-item") ? clone : clone.querySelector(".bp6-menu-item");
			const label = link?.querySelector(".bp6-text-overflow-ellipsis, .bp6-fill") ?? link;
			if (label) label.textContent = "Account security";
			const svg = link?.querySelector("svg");
			if (svg) {
				svg.setAttribute("data-icon", "lock");
				svg.setAttribute("viewBox", "0 0 16 16");
				svg.innerHTML =
					'<path fill-rule="evenodd" d="M13.96 7H12V3.95C12 1.77 10.21 0 8 0S4 1.77 4 3.95V7H1.96c-.55 0-.96.35-.96.9v6.91c0 .54.41 1.19.96 1.19h12c.55 0 1.04-.65 1.04-1.19V7.9c0-.55-.49-.9-1.04-.9zM6 7V3.95c0-1.09.9-1.97 2-1.97s2 .88 2 1.97V7H6z"></path>';
			}
			if (link) {
				link.removeAttribute("aria-disabled");
				link.classList.remove("bp6-intent-danger");
				if (link.tagName === "A") link.href = "/login/account";
			}
			clone.addEventListener("click", (event) => {
				event.preventDefault();
				event.stopPropagation();
				location.assign("/login/account");
			}, true);
			row.before(clone);
		}
	};

	let queued = false;
	new MutationObserver(() => {
		if (queued) return;
		queued = true;
		requestAnimationFrame(() => {
			queued = false;
			inject();
		});
	}).observe(document.documentElement, { childList: true, subtree: true });
})();
