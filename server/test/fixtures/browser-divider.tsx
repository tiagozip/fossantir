import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserFilterDivider } from "../../../web/gotham/browser-filter-divider";

const Fixture = () => {
	const [width, setWidth] = useState<number>();
	return (
		<div className="gx-br" style={{ height: 400 }}>
			<div className="gx-br-cols">
				<aside id="browser-filters" className="gx-br-filters" style={width === undefined ? undefined : { width }}>
					<div className="gx-br-filters-head">Filters</div>
				</aside>
				<BrowserFilterDivider width={width} onResize={setWidth} />
				<section className="gx-br-results">
					<div className="gx-br-results-head">Results</div>
				</section>
				<section className="gx-br-view">
					<div className="gx-br-frame">
						<div className="gx-br-pane">
							<div className="gx-br-overview">
								<div className="gx-br-colL" />
								<div className="gx-br-colR"><button type="button" onClick={(event) => { event.currentTarget.textContent = "Reader reached"; }}>Reader action</button></div>
							</div>
						</div>
					</div>
				</section>
			</div>
		</div>
	);
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<Fixture />);
