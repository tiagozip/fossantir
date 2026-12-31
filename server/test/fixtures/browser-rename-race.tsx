import { Button } from "@blueprintjs/core";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Browser } from "../../../web/gotham/browser";
import { type ArtifactFile, FileContext } from "../../../web/gotham/files";

const Fixture = () => {
	const [file, setFile] = useState<ArtifactFile>();
	return <FileContext.Provider value={setFile}><Button text="Acknowledge rename" onClick={() => file?.onRename("Renamed review")} /><Browser /></FileContext.Provider>;
};
const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
createRoot(root).render(<Fixture />);
