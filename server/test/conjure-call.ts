import type { Service } from "../router";

export async function call(service: Service, method: string, path: string, payload?: unknown) {
 const url = new URL(path, "http://localhost");
 const req = new Request(url, {method, body: payload === undefined ? undefined : JSON.stringify(payload), headers:{"content-type":"application/json"}});
 const response = await service.handle({url,req,path:url.pathname,method,body:()=>req.json().catch(()=>({}))});
 if (!response) throw new Error(`No handler for ${method} ${path}`);
 return response;
}
