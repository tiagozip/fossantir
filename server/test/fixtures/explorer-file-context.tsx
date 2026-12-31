import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Explorer } from "../../../web/gotham/explorer";
import { type ArtifactFile, FileContext } from "../../../web/gotham/files";

const Harness = () => {
	const [artifact, setArtifact] = useState<ArtifactFile>();
	return (
		<FileContext.Provider value={setArtifact}>
			<button type="button" aria-label="Simulate shell rename" onClick={() => artifact?.onRename("Renamed in shell")}>
				Rename
			</button>
			<Explorer />
		</FileContext.Provider>
	);
};

const root = document.getElementById("root");
if (!root) throw new Error("Missing Explorer mount point");
createRoot(root).render(<Harness />);
