import { createRoot } from "react-dom/client";
import { Video } from "../../../web/gotham/video";

const root = document.getElementById("root");
if (root) createRoot(root).render(<Video />);
