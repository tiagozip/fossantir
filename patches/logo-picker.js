(() => {
	const API = "/fossantir/api/settings";
	const OPTIONS = [
		{ value: "pltcorp", label: "pltcorp" },
		{ value: "cat", label: "Cat ears" },
		{ value: "cat-bowtie", label: "Cat ears and bowtie" },
	];

	const style = document.createElement("style");
	style.textContent = `
    .fsn-logo-backdrop { position: fixed; inset: 0; background: rgb(17 20 24 / 0.7); display: grid; place-items: center; z-index: 30; }
    .fsn-logo-dialog { width: min(520px, calc(100vw - 32px)); padding-bottom: 0; margin: 0; }
    .fsn-logo-options { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
    .fsn-logo-option { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 12px; cursor: pointer; border-radius: 4px; box-shadow: inset 0 0 0 1px rgb(17 20 24 / 0.15); }
    .fsn-logo-option:has(input:checked) { box-shadow: inset 0 0 0 2px #2d72d2; }
    .fsn-logo-option input { position: absolute; opacity: 0; pointer-events: none; }
    .fsn-logo-preview { width: 100%; height: 84px; display: grid; place-items: center; background: #252a31; border-radius: 3px; }
    .fsn-logo-preview img { height: 48px; }
    .fsn-logo-option span { font-size: 13px; text-align: center; }
  `;
	document.head.append(style);

	const open = async () => {
		const current = await fetch(API)
			.then((r) => r.json())
			.catch(() => ({ logo: "cat-bowtie" }));
		const backdrop = document.createElement("div");
		backdrop.className = "fsn-logo-backdrop";
		backdrop.innerHTML = `
      <div class="bp6-dialog fsn-logo-dialog" role="dialog" aria-labelledby="fsn-logo-title">
        <div class="bp6-dialog-header"><h4 class="bp6-heading" id="fsn-logo-title">Logo</h4></div>
        <div class="bp6-dialog-body">
          <p>Choose the logo shown in the sidebar. The page reloads to apply it.</p>
          <div class="fsn-logo-options" role="radiogroup">
            ${OPTIONS.map(
							(o) => `<label class="fsn-logo-option">
                <input type="radio" name="fsn-logo" value="${o.value}" ${o.value === current.logo ? "checked" : ""}>
                <div class="fsn-logo-preview"><img alt="" src="${API}/logo.svg?variant=${o.value}"></div>
                <span>${o.label}</span>
              </label>`,
						).join("")}
          </div>
        </div>
        <div class="bp6-dialog-footer"><div class="bp6-dialog-footer-actions">
          <button type="button" class="bp6-button" data-act="cancel"><span class="bp6-button-text">Cancel</span></button>
          <button type="button" class="bp6-button bp6-intent-primary" data-act="save"><span class="bp6-button-text">Save</span></button>
        </div></div>
      </div>`;
		const close = () => backdrop.remove();
		backdrop.addEventListener("click", (e) => {
			if (e.target === backdrop || e.target.closest("[data-act=cancel]"))
				close();
		});
		backdrop
			.querySelector("[data-act=save]")
			.addEventListener("click", async () => {
				const logo = backdrop.querySelector("input:checked")?.value;
				if (!logo || logo === current.logo) return close();
				await fetch(API, {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ logo }),
				});
				location.reload();
			});
		document.addEventListener("keydown", function onKey(e) {
			if (e.key !== "Escape") return;
			close();
			document.removeEventListener("keydown", onKey);
		});
		document.body.append(backdrop);
	};

	const inject = () => {
		const menu = document.querySelector(
			"ul.bp6-menu[class*=settings-app__sidebar]",
		);
		if (!menu || menu.querySelector("[data-fsn-logo]")) return;
		const sample = menu.querySelector("a.bp6-menu-item");
		const category = menu.querySelector("[class*=menu-category]");
		const header = category?.querySelector(".bp6-menu-header");
		if (!sample || !category || !header) return;
		const group = document.createElement("div");
		group.className = category.className;
		group.dataset.fsnLogo = "";
		const h = header.cloneNode(false);
		h.textContent = "Fossantir";
		const item = document.createElement("a");
		item.className = sample.className.replace(/\S*active\S*/g, "").trim();
		item.href = "#logo";
		item.textContent = "Logo";
		item.addEventListener("click", (e) => {
			e.preventDefault();
			open();
		});
		group.append(h, item);
		menu.append(group);
	};

	new MutationObserver(inject).observe(document.documentElement, {
		childList: true,
		subtree: true,
	});
})();
