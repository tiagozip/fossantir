import { Callout, InputGroup, Menu, MenuDivider, MenuItem } from "@blueprintjs/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, Failure, Loading, mountApp, Page, useLoad } from "./shared";

type DocEntry = { path: string; title: string; section: string };
type DocPage = { path: string; title: string; html: string };
type ReleaseNote = { id: string; type: string; title: string; description: string; date?: string; applicationTitle?: string };

const BASE = "/workspace/documentation/";

const currentPath = () => decodeURIComponent(window.location.pathname.slice(BASE.length));

const resolveLink = (from: string, href: string) => {
	const parts = from.split("/").slice(0, -1);
	for (const seg of href.split("#")[0].split("/")) {
		if (seg === "..") parts.pop();
		else if (seg && seg !== ".") parts.push(seg);
	}
	return parts.join("/");
};

const styles = `
#fossantir-app .docs-layout{display:grid;grid-template-columns:280px minmax(0,1fr);gap:20px;height:100%}
#fossantir-app .docs-nav{overflow:auto;max-height:calc(100vh - 140px)}
#fossantir-app .docs-article{padding:24px 32px;overflow:auto;max-height:calc(100vh - 140px);line-height:1.6;max-width:none}
#fossantir-app .docs-article pre{background:var(--fa-bg);padding:12px;overflow:auto}
#fossantir-app .docs-article table{border-collapse:collapse;display:block;overflow:auto}
#fossantir-app .docs-article td,#fossantir-app .docs-article th{border:1px solid var(--fa-line);padding:4px 8px;vertical-align:top}
#fossantir-app .docs-note{padding:10px 0;border-bottom:1px solid var(--fa-line)}
`;

const ReleaseNotes = () => {
	const notes = useLoad(() =>
		api<{ releaseNotes: ReleaseNote[] }>("/documentation/api/v2/release-notes/pagination", {
			method: "POST",
			body: { offset: 0, limit: 30 },
		}),
	);
	if (notes.loading) return <Loading />;
	if (notes.error) return <Failure message={notes.error} />;
	return (
		<article className="fossantir-card docs-article">
			<h1>Release notes</h1>
			{!notes.data?.releaseNotes.length && <div className="fossantir-empty">No release notes yet.</div>}
			{notes.data?.releaseNotes.map((n) => (
				<div className="docs-note" key={n.id}>
					<strong>{n.title}</strong>
					<div className="fossantir-muted">
						{[n.type.toLowerCase(), n.applicationTitle, n.date?.slice(0, 10)].filter(Boolean).join(", ")}
					</div>
					<div>{n.description.replaceAll("**", "")}</div>
				</div>
			))}
		</article>
	);
};

const Article = ({ path, navigate }: { path: string; navigate: (p: string) => void }) => {
	const page = useLoad(
		() => api<DocPage>(`/documentation/api/fossantir/docs/page?path=${encodeURIComponent(path)}`),
		path,
	);
	if (page.loading) return <Loading />;
	if (page.error) return <Failure message={page.error} />;
	return <DocBody doc={page.data as DocPage} navigate={navigate} />;
};

const DocBody = ({ doc, navigate }: { doc: DocPage; navigate: (p: string) => void }) => {
	const ref = useRef<HTMLElement>(null);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.innerHTML = doc.html;
		el.scrollTop = 0;
		const onClick = (e: MouseEvent) => {
			const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
			if (!href || /^[a-z]+:/i.test(href) || href.startsWith("#")) return;
			const target = resolveLink(doc.path, href);
			if (!target.endsWith(".md")) return;
			e.preventDefault();
			navigate(target);
		};
		el.addEventListener("click", onClick);
		return () => el.removeEventListener("click", onClick);
	}, [doc, navigate]);
	return <article ref={ref} className="fossantir-card docs-article bp6-running-text" />;
};

const Content = ({ path, navigate }: { path: string; navigate: (p: string) => void }) => {
	if (path === "release-notes") return <ReleaseNotes />;
	if (!path || path.endsWith(".md")) return <Article path={path || "README.md"} navigate={navigate} />;
	return (
		<div className="fossantir-card fossantir-pad">
			<Callout intent="primary" title="This page is not part of this build">
				The product documentation that links to {BASE}
				{path} is not shipped with fossantir. The fossantir docs and the release notes are in the list on the left.
			</Callout>
		</div>
	);
};

const App = () => {
	const [path, setPath] = useState(currentPath);
	const [filter, setFilter] = useState("");
	const docs = useLoad(() => api<DocEntry[]>("/documentation/api/fossantir/docs"));
	useEffect(() => {
		const style = document.createElement("style");
		style.textContent = styles;
		document.head.append(style);
		const onPop = () => setPath(currentPath());
		window.addEventListener("popstate", onPop);
		return () => {
			style.remove();
			window.removeEventListener("popstate", onPop);
		};
	}, []);
	const navigate = useCallback((next: string) => {
		window.history.pushState(null, "", `${BASE}${next}`);
		setPath(next);
	}, []);
	const needle = filter.trim().toLowerCase();
	const shown = (docs.data ?? []).filter(
		(d) => !needle || d.title.toLowerCase().includes(needle) || d.path.includes(needle),
	);
	const sections = [...new Set(shown.map((d) => d.section))];
	return (
		<Page title="Documentation" icon="manual">
			<div className="docs-layout">
				<div className="fossantir-card docs-nav">
					<div className="fossantir-pad">
						<InputGroup
							leftIcon="search"
							placeholder="Filter pages"
							value={filter}
							onChange={(e) => setFilter(e.target.value)}
						/>
					</div>
					{docs.loading && <Loading />}
					{docs.error && <Failure message={docs.error} />}
					<Menu>
						<MenuItem
							icon="notifications"
							text="Release notes"
							active={path === "release-notes"}
							onClick={() => navigate("release-notes")}
						/>
						{sections.map((section) => (
							<div key={section || "top"}>
								<MenuDivider title={section || "overview"} />
								{shown
									.filter((d) => d.section === section)
									.map((d) => (
										<MenuItem
											key={d.path}
											text={d.title}
											title={d.path}
											active={(path || "README.md") === d.path}
											onClick={() => navigate(d.path)}
										/>
									))}
							</div>
						))}
					</Menu>
				</div>
				<Content path={path} navigate={navigate} />
			</div>
		</Page>
	);
};

mountApp(App);
