import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SlideRelatedFields } from "../../../web/gotham/slides-related";
import type { SlideTemplate } from "../../../web/gotham/slides-template";

const Fields = () => {
	const [value, setValue] = useState<SlideTemplate>({});
	return <><SlideRelatedFields template={value} onChange={setValue} /><output>{JSON.stringify(value)}</output></>;
};

createRoot(document.getElementById("root")!).render(<Fields />);
