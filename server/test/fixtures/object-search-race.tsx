import { Popover, Button } from "@blueprintjs/core";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ObjectSearch } from "../../../web/gotham/object-search";

const Fixture = () => {
	const [mounted, setMounted] = useState(true);
	const [picked, setPicked] = useState("");
	const picker = <ObjectSearch placeholder="Find object" onPick={(obj) => setPicked(String(obj.__primaryKey))} />;
	return <>
		<button type="button" onClick={() => setMounted(!mounted)}>Toggle picker</button>
		<button type="button">Outside</button>
		<output aria-label="Picked object">{picked}</output>
		{mounted && (location.search === "?nested" ? <Popover content={picker}><Button text="Open picker" /></Popover> : picker)}
	</>;
};

const root = document.getElementById("root");
if (!root) throw new Error("Missing root");
createRoot(root).render(<Fixture />);
