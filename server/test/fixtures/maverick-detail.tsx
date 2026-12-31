import { Icons } from "@blueprintjs/icons";
import { getIconPaths } from "@blueprintjs/icons/lib/esm/allPaths";
import { createRoot } from "react-dom/client";
import { Maverick } from "../../../web/gotham/maverick";

Icons.setLoaderOptions({ loader: async (name, size) => getIconPaths(name, size) });
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(<Maverick />);
