import { describe, expect, test } from "bun:test";
import { addressesIn } from "../../scripts/operations/addresses";
import { createClientIndex } from "../../scripts/operations/clients";

const addresses = {
	eddieApi: "/eddie/api",
	gaia: "/gaia/api",
	artifactsServiceApi: "/artifacts/api",
	opusServerApi: "/opus-server/api",
	slate: "/slate",
	"slate-api": "/slate/api",
	reportApi: "/foundry-report/api",
	transformsAgentsServiceApi: "/transforms-agents-service/api",
};
const client = (name: string, service = "PetService") =>
	`var u=void 0,${name}=function(){function e(e){this.bridge=e}return e.prototype.get=function(e){return this.bridge.call("${service}","get","GET","/pets/{id}",u,u,u,[e],u,u)},e}();`;
const definition = `100:function(e,t,n){"use strict";n.d(t,{P:()=>i});${client("i")}}`;

const keysFor = (...modules: string[]) => {
	const index = createClientIndex(addresses);
	for (const text of modules) index.add(/^(\d+):/.exec(text)?.[1] ?? "head", text);
	return [...(index.resolve().get("PetService.get.GET./pets/{id}")?.keys() ?? [])].sort();
};

describe("service client patterns", () => {
	test("fetchClientOrUndefined in another module", () => {
		expect(keysFor(definition, `200:function(e,t,n){var r=n(100),s=n(5);let c=()=>(0,s.f)().fetchClientOrUndefined(r.P,"eddieApi")}`)).toEqual(["eddieApi"]);
	});

	test("a bridge factory from a shared module", () => {
		const factories = `300:function(e,t,n){n.d(t,{j3:()=>g,Kp:()=>m});var a=n(7),o=n(8);let g=()=>y("gaia"),m=()=>y("maverick");function y(i){let q=(0,o.wR)(i);if(null==q)throw Error("no api");return new a.FetchBridge({baseUrl:q,token:o.LP})}}`;
		expect(keysFor(definition, factories, `200:function(e,t,n){var r=n(100),s=n(300);function c(){return new r.P((0,s.j3)())}}`)).toEqual(["gaia"]);
	});

	test("an inline bridge with a dispatchless fallback", () => {
		expect(keysFor(`${client("nA")}let nR=t_(()=>new nA(new e7.FetchBridge({baseUrl:eP("artifactsServiceApi")||eI("artifactsServiceApiDispatchless"),token:e5})));`)).toEqual(["artifactsServiceApi", "artifactsServiceApiDispatchless"]);
	});

	test("a factory whose variable reuses a parameter name of the module", () => {
		const factories = `300:function(i,o,e){e.d(o,{Qn:()=>a});var n=e(7),c=e(8);let a=()=>{let i=(0,n.O3)("artifactsServiceApi")||(0,n.O3)("artifactsServiceApiDispatchless");if(null==i)throw Error("Unable to hit it.");return new c.FetchBridge({baseUrl:i})}}`;
		expect(keysFor(definition, factories, `200:function(e,t,n){var r=n(100),s=n(300);let c=new r.P((0,s.Qn)())}`)).toEqual(["artifactsServiceApi", "artifactsServiceApiDispatchless"]);
	});

	test("an immediately called bridge factory", () => {
		expect(keysFor(`${client("nA")}let nR=(0,Z.Z)(()=>new nA(function(t){let n=(0,X.wR)(t);return new m.FetchBridge({baseUrl:n,token:o.LP})}("gaia")));`)).toEqual(["gaia"]);
	});

	test("a wrapper that delegates through its own bridge", () => {
		const wrapper = `400:function(e,t,n){n.d(t,{W:()=>w});var r=n(100);class w{bridge;delegate;constructor(e){this.bridge=e,this.delegate=new r.P(this.bridge)}get(...e){return this.delegate.get(...e)}}}`;
		expect(keysFor(definition, wrapper, `200:function(e,t,n){var r=n(400),s=n(5);let c=(0,s.f)().fetchClient(r.W,"eddieApi")}`)).toEqual(["eddieApi"]);
	});

	test("a getter on an object literal", () => {
		const config = `500:function(e,t,n){n.d(t,{O:()=>o});let o={isUat:()=>!1,getOpusServerApi:()=>q()?"opusServerUatApi":"opusServerApi"}}`;
		expect(keysFor(definition, config, `200:function(e,t,n){var r=n(100),O=n(500);class k{constructor(t){this.a=t.fetchClient(r.P,O.O.getOpusServerApi())}}}`)).toEqual(["opusServerApi", "opusServerUatApi"]);
	});

	test("an enum key and an arrow that receives the bridge", () => {
		expect(keysFor(`${client("nA")}var i,E;(i=E||(E={})).REPORT="reportApi",i.OTHER="eddieApi";let c=Eq(e=>new nA(e),E.REPORT);`)).toEqual(["reportApi"]);
	});

	test("a key built from a template is not read as its own prefix", () => {
		expect(keysFor(`${client("nA")}function I(){try{let e=(0,R.y)("slate");return\`\${e}-api\`}catch{return"slate-api"}}let O=(0,A.j)(nA,I());`)).toEqual(["slate-api"]);
	});

	test("a function that takes the class and picks the key", () => {
		expect(keysFor(definition, `200:function(e,t,n){var a=n(100);let s=(0,o.Z)((t=>{let n=(0,r.f)();return n.fetchClientOrUndefined(t,"eddieDispatchlessApi")??n.fetchClient(t,"eddieApi")})(a.P))}`)).toEqual(["eddieApi", "eddieDispatchlessApi"]);
	});

	test("a subclass", () => {
		expect(keysFor(definition, `200:function(e,t,n){var a=n(100);class b extends a.P{upload(e){return e}}let c=x.fetchClient(b,"eddieApi")}`)).toEqual(["eddieApi"]);
	});

	test("a literal address", () => {
		expect(keysFor(`${client("nA")}let O=h((e,t)=>new nA((0,g.o)(()=>"/transforms-agents-service/api",a)).get(t));`)).toEqual(["transformsAgentsServiceApi"]);
	});
});

describe("addresses left unknown", () => {
	test("a parameter is not mistaken for an outer variable with the same name", () => {
		expect(keysFor(`${client("nA")}let q="eddieApi";function make(q){return new nA(q)}`)).toEqual([]);
	});

	test("module versions that disagree about the exported class", () => {
		const other = `100:function(e,t,n){"use strict";n.d(t,{P:()=>i});${client("i", "ToyService")}}`;
		expect(keysFor(definition, other, `200:function(e,t,n){var r=n(100);let c=x.fetchClient(r.P,"eddieApi")}`)).toEqual([]);
	});

	test("a class that is never constructed", () => {
		expect(keysFor(definition)).toEqual([]);
	});
});

test("shell addresses keep only api urls on the foundry host", () => {
	expect(addressesIn(`{&quot;gaia&quot;:&quot;https://foundry.example.com/gaia/api&quot;,"app":"/workspace/gaia","docs":"https://other.example/api"}`)).toEqual({ gaia: "https://foundry.example.com/gaia/api" });
});
