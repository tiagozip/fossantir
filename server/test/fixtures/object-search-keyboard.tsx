import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ObjectSearch } from "../../../web/gotham/object-search";

const App = () => {
	const [picked, setPicked] = useState("");
	return (
		<>
			<output aria-label="Picked object">{picked}</output>
			<ObjectSearch placeholder="Find object" onPick={(object) => setPicked(object.__primaryKey)} />
		</>
	);
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
