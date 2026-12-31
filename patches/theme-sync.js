(() => {
	const KEY = "foundry:color-theme";
	const VALUES = ["light", "dark", "system"];
	const VERSIONS = ["bp6", "bp5", "bp4"];
	const SCOPED_ROOTS = {
		"/workspace/control-panel":
			'[class*="control-panel-shell__color-scheme__"]',
	};
	const media = window.matchMedia("(prefers-color-scheme: dark)");
	const nativeSet = Storage.prototype.setItem;
	const nativeRemove = Storage.prototype.removeItem;

  const stored = () => {
    try {
      let value = null;
      if (window.location.pathname.startsWith("/workspace/control-panel")) {
        value = window.localStorage.getItem(KEY + ":control-panel-app");
      }
      return value ?? window.localStorage.getItem(KEY);
    } catch {
      return null;
    }
  };

	const onApp = (apps) =>
		apps.some((prefix) => window.location.pathname.startsWith(prefix));

	const version = () =>
		VERSIONS.find((prefix) =>
			document.querySelector(`[class*="${prefix}-"]`),
		) ?? VERSIONS[0];

	function createDarkCssGenerator() {
		const SURFACE = "#252a31";
		const PAGE = "#1c2127";
		const RAISED = "#2f343c";
		const BORDER_SOLID = "#383e47";
		const TEXT = "#f6f7f9";
		const MUTED = "#abb3bf";

		const HEX =
			/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
		const RGB =
			/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)/g;

		function parseColor(token) {
			if (token.startsWith("#")) {
				let h = token.substring(1);
				if (h.length === 3 || h.length === 4) {
					h = Array.from(h)
						.map((c) => c + c)
						.join("");
				}
				const r = parseInt(h.substring(0, 2), 16);
				const g = parseInt(h.substring(2, 4), 16);
				const b = parseInt(h.substring(4, 6), 16);
				const a = h.length === 8 ? parseInt(h.substring(6, 8), 16) / 255 : 1.0;
				return [r, g, b, a];
			}
			const m = RGB.exec(token);
			if (!m) return null;
			RGB.lastIndex = 0;
			const r = parseInt(m[1], 10);
			const g = parseInt(m[2], 10);
			const b = parseInt(m[3], 10);
			let a = 1.0;
			if (m[4] !== undefined) {
				a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
			}
			return [r, g, b, a];
		}

		function lum(r, g, b) {
			const c = (v) => {
				v /= 255;
				return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
			};
			return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
		}

		function contrast(a, b) {
			const la = lum(a[0], a[1], a[2]);
			const lb = lum(b[0], b[1], b[2]);
			return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
		}

		function toHex(r, g, b, a = 1.0) {
			const hex = (x) => Math.round(x).toString(16).padStart(2, "0");
			const base = `#${hex(r)}${hex(g)}${hex(b)}`;
			return a >= 0.995 ? base : `${base}${hex(a * 255)}`;
		}

		const SURFACE_RGB = [0x25, 0x2a, 0x31];

		function rgbToHsv(r, g, b) {
			const max = Math.max(r, g, b),
				min = Math.min(r, g, b);
			const d = max - min;
			let h = 0,
				s = max === 0 ? 0 : d / max,
				v = max;
			if (max !== min) {
				switch (max) {
					case r:
						h = (g - b) / d + (g < b ? 6 : 0);
						break;
					case g:
						h = (b - r) / d + 2;
						break;
					case b:
						h = (r - g) / d + 4;
						break;
				}
				h /= 6;
			}
			return [h, s, v];
		}

		function hsvToRgb(h, s, v) {
			let r, g, b;
			const i = Math.floor(h * 6);
			const f = h * 6 - i;
			const p = v * (1 - s);
			const q = v * (1 - f * s);
			const t = v * (1 - (1 - f) * s);
			switch (i % 6) {
				case 0:
					(r = v), (g = t), (b = p);
					break;
				case 1:
					(r = q), (g = v), (b = p);
					break;
				case 2:
					(r = p), (g = v), (b = t);
					break;
				case 3:
					(r = p), (g = q), (b = v);
					break;
				case 4:
					(r = t), (g = p), (b = v);
					break;
				case 5:
					(r = v), (g = p), (b = q);
					break;
			}
			return [r, g, b];
		}

		function lighten(r, g, b, target = 6.2) {
			let [h, s, v] = rgbToHsv(r / 255, g / 255, b / 255);
			let rr, gg, bb;
			for (let i = 0; i < 40; i++) {
				const rgb = hsvToRgb(h, s, v);
				rr = Math.round(rgb[0] * 255);
				gg = Math.round(rgb[1] * 255);
				bb = Math.round(rgb[2] * 255);
				if (contrast([rr, gg, bb], SURFACE_RGB) >= target) {
					return [rr, gg, bb];
				}
				v = Math.min(1.0, v + 0.03);
				s = Math.max(0.0, s - 0.015);
			}
			return [rr, gg, bb];
		}

		function mapBg(color, interactive) {
			const [r, g, b, a] = color;
			const l = lum(r, g, b);
			if (a < 0.995) {
				if (
					a >= 0.04 &&
					l < 0.12 &&
					Math.max(r, g, b) - Math.min(r, g, b) < 40
				) {
					return toHex(255, 255, 255, a);
				}
				if (l > 0.8 && a >= 0.3) {
					const base = parseColor(interactive ? RAISED : SURFACE);
					return toHex(base[0], base[1], base[2], a);
				}
				return null;
			}
			if (l > 0.8) {
				if (interactive) return RAISED;
				if (l > 0.93 && r === 255 && g === 255 && b === 255) return SURFACE;
				if (
					(r === 0xfc && g === 0xfc && b === 0xfd) ||
					(r === 0xf6 && g === 0xf7 && b === 0xf9)
				)
					return PAGE;
				return l < 0.9 ? RAISED : SURFACE;
			}
			if (l > 0.45) return BORDER_SOLID;
			return null;
		}

		function mapText(color) {
			const [r, g, b, a] = color;
			if (a < 0.2) return null;
			if (lum(r, g, b) > 0.7) return null;
			const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
			if (contrast([r, g, b], SURFACE_RGB) >= 4.5 && a >= 0.99) return null;
			if (sat < 0.12) {
				if (a < 0.99) return MUTED;
				return lum(r, g, b) < 0.06 ? TEXT : MUTED;
			}
			const [nr, ng, nb] = lighten(r, g, b);
			return toHex(nr, ng, nb, a < 0.99 ? a : 1.0);
		}

		function mapBorder(color) {
			const [r, g, b, a] = color;
			const l = lum(r, g, b);
			if (a < 0.995) {
				if (
					l < 0.12 &&
					Math.max(r, g, b) - Math.min(r, g, b) < 40 &&
					a >= 0.04
				) {
					return toHex(255, 255, 255, Math.max(a, 0.2));
				}
				return null;
			}
			if (l > 0.55) return l > 0.8 ? "#404854" : "#5f6b7c";
			return null;
		}

		function subColors(value, fn) {
			value = value.replace(HEX, (m) => {
				const c = parseColor(m);
				if (!c) return m;
				const out = fn(c);
				return out || m;
			});
			value = value.replace(RGB, (m) => {
				const c = parseColor(m);
				if (!c) return m;
				const out = fn(c);
				return out || m;
			});
			return value;
		}

		const BG_PROPS = new Set(["background", "background-color"]);
		const TEXT_PROPS = new Set([
			"color",
			"fill",
			"stroke",
			"caret-color",
			"text-decoration-color",
		]);
		const BORDER_PROPS = new Set([
			"border",
			"border-top",
			"border-bottom",
			"border-left",
			"border-right",
			"border-color",
			"border-top-color",
			"border-bottom-color",
			"border-left-color",
			"border-right-color",
			"outline",
			"outline-color",
			"box-shadow",
			"border-block",
			"border-inline",
		]);

		function transformRule(selector, style) {
			const interactive =
				/:(hover|active|focus|focus-within)|-hover|-active|-selected|-focused/.test(
					selector,
				);
			let newCss = "";
			for (let i = 0; i < style.length; i++) {
				const prop = style[i];
				let value = style.getPropertyValue(prop);
				const important = style.getPropertyPriority(prop) === "important";
				if (value.includes("url(")) continue;

				let newVal = null;
				if (BG_PROPS.has(prop)) {
					newVal = subColors(value, (c) => mapBg(c, interactive));
				} else if (TEXT_PROPS.has(prop)) {
					newVal = subColors(value, mapText);
				} else if (BORDER_PROPS.has(prop)) {
					newVal = subColors(value, mapBorder);
				}

				if (newVal !== null && newVal !== value) {
					if (prop === "background" && newVal.includes("gradient"))
						newVal = SURFACE;
					newCss += `${prop}: ${newVal}${important ? " !important" : ""}; `;
				}
			}
			return newCss;
		}

		function keepSelector(sel) {
			if (/bp6-dark|bp5-dark|bp4-dark|pt-dark/.test(sel)) return false;
			if (/monaco|colorpicker|\.vs\b|hc-black|vs-dark|action-widget/.test(sel))
				return false;
			const classes = sel.match(/\.-?[_a-zA-Z][\w-]*/g);
			if (!classes) return true;
			return classes.some(
				(c) =>
					!/^bp\d-/.test(c.substring(1)) && !c.substring(1).startsWith("bp-"),
			);
		}

		return function processStyleSheet(sheet) {
			try {
				if (!sheet.cssRules) return "";
			} catch {
				return "";
			}
			let out = "";
			for (let i = 0; i < sheet.cssRules.length; i++) {
				const rule = sheet.cssRules[i];
				if (rule.type === CSSRule.STYLE_RULE) {
					const sel = rule.selectorText;
					if (!sel || !keepSelector(sel)) continue;
					const newCss = transformRule(sel, rule.style);
					if (newCss) {
						out += `body.bp6-dark ${sel}, body.bp5-dark ${sel}, body.bp4-dark ${sel} { ${newCss} }\n`;
					}
				} else if (
					rule.type === CSSRule.MEDIA_RULE ||
					rule.type === CSSRule.SUPPORTS_RULE
				) {
					const nested = processStyleSheet(rule);
					if (nested) {
						out += `@${rule.type === CSSRule.MEDIA_RULE ? "media" : "supports"} ${rule.conditionText} {\n${nested}}\n`;
					}
				}
			}
			return out;
		};
	}

	let dynamicStyleEl = null;
	const processedSheets = new Set();

	const updateDynamicCss = () => {
		try {
			if (!dynamicStyleEl) {
				dynamicStyleEl = document.createElement("style");
				dynamicStyleEl.id = "fossantir-dynamic-dark";
				document.head.appendChild(dynamicStyleEl);

				const extra = `
          body.bp6-dark [class*="widget-preview"],
          body.bp6-dark [class*="preview-card"],
          body.bp6-dark [class*="welcome-banner"],
          body.bp6-dark [class*="banner"],
          body.bp6-dark [class*="object-icon"],
          body.bp6-dark .leaflet-tile,
          body.bp6-dark .mapboxgl-canvas {
            filter: invert(1) hue-rotate(180deg) brightness(1.2);
          }
          body.bp6-dark [class*="vertex-time-selector-component__live-button"] { color: #8abbff !important; }
          body.bp6-dark [class*="notepad-components__preview-illustration-clip"] { opacity: .16 !important; }
          body.bp6-dark [class*="resource-panel-graphql__"] .bp6-text-muted,
          body.bp6-dark [class*="resource-panel-graphql__"] [class*="compass-resources__"],
          body.bp6-dark [class*="resource-panel-graphql__"] .bp6-editable-text-content { color: #d3d8de !important; }
        `;
				dynamicStyleEl.appendChild(document.createTextNode(extra));
			}

			const process = createDarkCssGenerator();
			let css = "";
			for (let i = 0; i < document.styleSheets.length; i++) {
				const sheet = document.styleSheets[i];
				if (sheet.ownerNode === dynamicStyleEl) continue;
				if (processedSheets.has(sheet)) continue;
				try {
					if (!sheet.cssRules) continue;
				} catch {
					continue;
				}

				const generated = process(sheet);
				if (generated) css += generated;
				processedSheets.add(sheet);
			}
			if (css) {
				dynamicStyleEl.appendChild(document.createTextNode(css));
			}
		} catch (e) {
		}
	};

	const sheets = (target) => {
		if (target) {
			updateDynamicCss();
		}
	};

	const scoped = (target) => {
		const entry = Object.entries(SCOPED_ROOTS).find(([prefix]) =>
			window.location.pathname.startsWith(prefix),
		);
		const root = entry ? document.querySelector(entry[1]) : null;
		if (root == null) return;
		for (const prefix of VERSIONS) {
			const name = `${prefix}-dark`;
			if (name !== target) root.classList.remove(name);
		}
		if (target) root.classList.add(target);
	};

	const apply = () => {
		if (!document.body) return;
		const value = stored();
		const dark = value === "dark" || (value === "system" && media.matches);
		const target = dark ? `${version()}-dark` : null;
		for (const prefix of VERSIONS) {
			const name = `${prefix}-dark`;
			if (name !== target) document.body.classList.remove(name);
		}
		if (target) document.body.classList.add(target);
		scoped(target);
		sheets(target);
	};

	apply();
	media.addEventListener("change", apply);
	window.addEventListener("storage", apply);
	document.addEventListener("DOMContentLoaded", () => {
		apply();
		new MutationObserver(() => {
			apply();
			if (
				document.body.classList.contains("bp6-dark") ||
				document.body.classList.contains("bp5-dark") ||
				document.body.classList.contains("bp4-dark")
			) {
				updateDynamicCss();
			}
		}).observe(document.head, { childList: true, subtree: true });

		new MutationObserver(apply).observe(document.body, { childList: true });
		if (!onApp(Object.keys(SCOPED_ROOTS))) return;
		let queued = false;
		new MutationObserver(() => {
			if (queued) return;
			queued = true;
			requestAnimationFrame(() => {
				queued = false;
				apply();
			});
		}).observe(document.body, { childList: true, subtree: true });
	});

	const save = (value) =>
		fetch("/backpack-rest/api/user-preferences/overrides", {
			method: "PUT",
			credentials: "same-origin",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				crossApp: [
					{
						preferenceId: "ca-dark-mode-id",
						value: value == null ? null : { type: "string", string: value },
					},
				],
				app: {},
			}),
		}).catch(() => {});

  const mirror = (body) => {
    try {
      const parsed = JSON.parse(body);
      const crossEntry = parsed.crossApp?.find((item) => item.preferenceId === "ca-dark-mode-id");
      if (crossEntry !== undefined) {
        const value = crossEntry.value?.string;
        if (value == null) nativeRemove.call(window.localStorage, KEY);
        else if (VALUES.includes(value)) nativeSet.call(window.localStorage, KEY, value);
      }
      
      const cpEntry = parsed.app?.["control-panel-app"]?.find((item) => item.preferenceId === "control-panel-dark-mode-id");
      if (cpEntry !== undefined) {
        const value = cpEntry.value?.string;
        if (value == null) nativeRemove.call(window.localStorage, KEY + ":control-panel-app");
        else if (VALUES.includes(value)) nativeSet.call(window.localStorage, KEY + ":control-panel-app", value);
      }
      apply();
    } catch {}
  };

	const nativeFetch = window.fetch;
	window.fetch = function (input, init) {
		const url =
			typeof input === "string" ? input : (input?.url ?? String(input));
		if (
			init?.method === "PUT" &&
			url.includes("/backpack-rest/api/user-preferences/overrides") &&
			typeof init.body === "string"
		)
			mirror(init.body);
		return nativeFetch.call(this, input, init);
	};

	const nativeSend = XMLHttpRequest.prototype.send;
	const nativeOpen = XMLHttpRequest.prototype.open;
	XMLHttpRequest.prototype.open = function (method, url, ...rest) {
		this.fossantirPref =
			method === "PUT" &&
			String(url).includes("/backpack-rest/api/user-preferences/overrides");
		return nativeOpen.call(this, method, url, ...rest);
	};
	XMLHttpRequest.prototype.send = function (body) {
		if (this.fossantirPref && typeof body === "string") mirror(body);
		return nativeSend.call(this, body);
	};

	Storage.prototype.setItem = function (key, value) {
		nativeSet.call(this, key, value);
		if (this !== window.localStorage || key !== KEY || !VALUES.includes(value))
			return;
		apply();
		save(value);
	};
	Storage.prototype.removeItem = function (key) {
		nativeRemove.call(this, key);
		if (this !== window.localStorage || key !== KEY) return;
		apply();
		save(null);
	};
})();
