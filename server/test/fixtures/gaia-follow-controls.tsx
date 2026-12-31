import { createRoot } from "react-dom/client";
import { GaiaFollowControls, useGaiaFollow } from "../../../web/gotham/gaia-follow";

const Fixture = () => {
	const follow = useGaiaFollow({mapId: "map"});
	return <GaiaFollowControls follow={follow} getCamera={() => ({camera:{lon:0,lat:0,width:800,height:600,zoom:6,bearing:0,pitch:0}, cursor:null, selection:null})} />;
};
const root = document.getElementById("root");
if (root) createRoot(root).render(<Fixture />);
