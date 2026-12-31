import { createRoot } from "react-dom/client";
import { useWorkbenchSave } from "../../../web/gotham/workbench-save";

const App = () => {
	const { persist } = useWorkbenchSave("board");
	return <><button type="button" onClick={() => void persist("board", { revision: 1 })}>Save first</button><button type="button" onClick={() => void persist("board", { revision: 2 })}>Save second</button></>;
};
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
