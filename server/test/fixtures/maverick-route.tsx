import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Maverick } from "../../../web/gotham/maverick";

const Route = () => {
	const [path, setPath] = useState(location.pathname);
	useEffect(() => {
		const sync = () => setPath(location.pathname);
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, []);
	return path === "/workspace/maverick" ? <Maverick /> : <main data-testid="destination">Dossier</main>;
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<Route />);
