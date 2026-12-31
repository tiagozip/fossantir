import type { BundleAlias } from "./bundle-alias";

export const datasetAppBundle =
	"982a3f82ad7b4c9a642bba2a8b1511eae31c9e293997e9ca61c45d8f5303c049.js";

export const fileMenuBuildAnchor =
	"w=e1.useMemo(()=>Object.values(e76.e).map(t=>({type:\"button\",category:(0,aV.R1)(tef),icon:d===t?e1.createElement(nd.TickIcon,null):(0,e77.k)(t),text:(0,tee.T)(t),onClick:()=>p(t)})),[d,p])";

export const fileMenuBuildReplacement =
	"w=e1.useMemo(()=>[...Object.values(e76.e).map(t=>({type:\"button\",category:(0,aV.R1)(tef),icon:d===t?e1.createElement(nd.TickIcon,null):(0,e77.k)(t),text:(0,tee.T)(t),onClick:()=>p(t)})),{type:\"button\",category:\"File\",icon:e1.createElement(nd.PlayIcon,null),text:(0,aV.R1)(e21),onClick:()=>{(0,ek6.s6)({branchId:n,datasetRid:t,fallbackBranchIds:(0,ek6.HU)(n),isForced:!1,runBuildLevel:3}).then(e=>{null!=e&&s?.monitorBuilds([{buildRid:e,branchId:n}]),OI.x.show((0,ek4.PF)(e))},e=>OI.x.show((0,ek4.jn)(e)))}}],[d,p,t,n,s])";

export const datasetAppBundleAliases = (): Record<string, BundleAlias> => ({
	[datasetAppBundle]: {
		from: datasetAppBundle,
		force: true,
		replaces: [[fileMenuBuildAnchor, fileMenuBuildReplacement]],
	},
});
