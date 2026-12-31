import {
	Callout,
	Icon,
	type IconName,
	OverlayToaster,
	PortalProvider,
	Spinner,
} from "@blueprintjs/core";
import {
	type ComponentType,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { createRoot } from "react-dom/client";

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

export const api = async <T,>(
	path: string,
	init: { method?: string; body?: unknown } = {},
): Promise<T> => {
	const response = await fetch(path, {
		method: init.method ?? "GET",
		headers:
			init.body === undefined
				? undefined
				: { "content-type": "application/json" },
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
	});
	const data = await response.json().catch(() => ({}));
	if (!response.ok)
		throw new ApiError(
			data.error ?? `request failed with ${response.status}`,
			response.status,
		);
	return data as T;
};

let toaster: ReturnType<typeof OverlayToaster.createAsync> | undefined;

export const toast = async (
	message: string,
	intent: "success" | "danger" = "success",
) => {
	toaster ??= OverlayToaster.createAsync({ position: "top" });
	(await toaster).show({ message, intent, timeout: 3500 });
};

export const useLoad = <T,>(load: () => Promise<T>, key = "") => {
	const [state, setState] = useState<{
		data?: T;
		error?: string;
		loading: boolean;
	}>({ loading: true });
	const [tick, setTick] = useState(0);
	const latest = useRef(load);
	const current = useRef("");
	latest.current = load;
	useEffect(() => {
		const id = `${key}:${tick}`;
		current.current = id;
		setState((s) => ({ ...s, loading: true }));
		latest.current().then(
			(data) => current.current === id && setState({ data, loading: false }),
			(e: Error) =>
				current.current === id &&
				setState({ error: e.message, loading: false }),
		);
	}, [tick, key]);
	return { ...state, reload: () => setTick((n) => n + 1) };
};

export const Loading = () => (
	<div style={{ padding: 48, display: "flex", justifyContent: "center" }}>
		<Spinner size={32} />
	</div>
);

export const Failure = ({ message }: { message: string }) => (
	<Callout intent="danger" title="Something went wrong">
		{message}
	</Callout>
);

export const Page = ({
	title,
	icon,
	actions,
	children,
}: {
	title: string;
	icon: IconName;
	actions?: ReactNode;
	children: ReactNode;
}) => (
	<div className="fossantir-page">
		<header className="fossantir-topbar">
			<span className="fossantir-topbar-icon">
				<Icon icon={icon} size={20} />
			</span>
			<h1>{title}</h1>
			<div className="fossantir-topbar-actions">{actions}</div>
		</header>
		<div className="fossantir-body">{children}</div>
	</div>
);

const styles = `
#fossantir-app{--fa-bg:#f6f7f9;--fa-panel:#fff;--fa-line:#dce0e5;--fa-text:#1c2127;--fa-muted:#5f6b7c;--fa-accent-bg:#fff3e5;flex:1 1 auto;width:100%;height:100%;min-width:0;display:flex;flex-direction:column;background:var(--fa-bg);color:var(--fa-text);font-size:14px;overflow:hidden}
#fossantir-app.bp6-dark{--fa-bg:#252a31;--fa-panel:#2f343c;--fa-line:#404854;--fa-text:#f6f7f9;--fa-muted:#abb3bf;--fa-accent-bg:#3b3226}
#fossantir-app .fossantir-page{display:flex;flex-direction:column;height:100%}
#fossantir-app .fossantir-topbar{display:flex;align-items:center;height:50px;flex:none;background:var(--fa-panel);border-bottom:1px solid var(--fa-line)}
#fossantir-app .fossantir-topbar-icon{display:flex;align-items:center;justify-content:center;width:50px;height:50px;background:var(--fa-accent-bg);color:#c87619;border-right:1px solid var(--fa-line)}
#fossantir-app .fossantir-topbar h1{margin:0 0 0 16px;font-size:16px;font-weight:600;flex:1}
#fossantir-app .fossantir-topbar-actions{display:flex;gap:8px;padding-right:16px}
#fossantir-app .fossantir-body{flex:1;overflow:auto;padding:20px}
#fossantir-app .fossantir-card{background:var(--fa-panel);border:1px solid var(--fa-line);border-radius:2px}
#fossantir-app .fossantir-card>.bp6-html-table{width:100%}
#fossantir-app .fossantir-row{display:flex;gap:12px;align-items:center}
#fossantir-app .fossantir-muted{color:var(--fa-muted)}
#fossantir-app .fossantir-avatar{width:20px;height:20px;border-radius:50%;object-fit:cover;vertical-align:middle;margin-right:6px}
#fossantir-app .fossantir-mono{font-family:"Source Code Pro",ui-monospace,monospace;font-size:12px}
#fossantir-app .fossantir-empty{padding:48px 20px;text-align:center;color:var(--fa-muted)}
#fossantir-app .fossantir-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px}
#fossantir-app .fossantir-pad{padding:16px}
#fossantir-app .fossantir-scroll{max-height:420px;overflow:auto}
.fossantir-hidden-main{display:none!important}
`;

const embeddedStyles = `
html,body{overflow:hidden!important}
#fossantir-app{position:fixed;inset:0;z-index:2000;width:auto;height:auto}
.bp6-portal{z-index:3000}
`;

const embedded =
	new URLSearchParams(window.location.search).get("embedded") === "1";

const media = window.matchMedia("(prefers-color-scheme: dark)");

const wantsDark = () => {
	if (document.body.classList.contains("bp6-dark")) return true;
	const stored = (() => {
		try {
			return window.localStorage.getItem("foundry:color-theme");
		} catch {
			return null;
		}
	})();
	return stored === "dark" || (stored === "system" && media.matches);
};

const Root = ({ App, host }: { App: ComponentType; host: HTMLElement }) => {
	const [dark, setDark] = useState(wantsDark);
	useEffect(() => {
		const sync = () => setDark(wantsDark());
		const observer = new MutationObserver(sync);
		observer.observe(document.body, {
			attributes: true,
			attributeFilter: ["class"],
		});
		media.addEventListener("change", sync);
		window.addEventListener("storage", sync);
		const timer = window.setInterval(sync, 500);
		return () => {
			observer.disconnect();
			media.removeEventListener("change", sync);
			window.removeEventListener("storage", sync);
			window.clearInterval(timer);
		};
	}, []);
	useEffect(() => {
		host.classList.toggle("bp6-dark", dark);
	}, [dark, host]);
	return (
		<PortalProvider portalClassName={dark ? "bp6-dark" : ""}>
			<App />
		</PortalProvider>
	);
};

export const mountApp = (App: ComponentType) => {
	const attach = () => {
		const main = document.querySelector<HTMLElement>(
			'[class*="shell-application__main-content__"]',
		);
		if (!main?.parentElement) return false;
		const style = document.createElement("style");
		style.textContent = embedded ? `${styles}${embeddedStyles}` : styles;
		document.head.append(style);
		const root = document.createElement("div");
		root.id = "fossantir-app";
		main.classList.add("fossantir-hidden-main");
		main.after(root);
		createRoot(root).render(<Root App={App} host={root} />);
		return true;
	};
	if (attach()) return;
	const observer = new MutationObserver(() => {
		if (attach()) observer.disconnect();
	});
	observer.observe(document.documentElement, {
		childList: true,
		subtree: true,
	});
};
