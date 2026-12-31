import { createRoot } from "react-dom/client";
import { GraphImport } from "../../../web/gotham/graph-import";

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(<GraphImport disabled={false} onDragObjects={() => undefined} onImport={(payload) => { root.dataset.imported = JSON.stringify(payload.objects.map((object) => object.__primaryKey)); }} />);
}
