import { expect, test } from "bun:test";
import service from "../services/ontologize-jobs";

const call = async (method: string, path: string, payload: unknown = {}, status = 200) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await service.handle({req: new Request(url, {method}), url, path: url.pathname, method, body: async () => payload});
 expect(response?.status).toBe(status);
 return response!.json();
};

test("ontologize object jobs persist, filter by import, update, build and delete", async () => {
 const importRid = `ri.gotham.main.import.${crypto.randomUUID()}`;
 const created = await call("POST", "/ontologize/create-ontologize-job", {importRid, gothamObjectTypeUri: "com.example.person", separateDocumentMediaSet: true});
 const other = await call("POST", "/ontologize/create-ontologize-job", {importRid: `${importRid}-other`, gothamObjectTypeUri: "com.example.vehicle"});
 expect((await call("GET", "/ontologize/all-object-jobs")).some((job: {rid: string}) => job.rid === created.rid)).toBe(true);
 expect((await call("GET", `/ontologize/all-object-jobs/${importRid}`)).map((job: {rid: string}) => job.rid)).toEqual([created.rid]);
 expect((await call("GET", `/ontologize/object-job/${created.rid}`)).gothamObjectTypeUri).toBe("com.example.person");
 const updated = await call("PUT", `/ontologize/${created.rid}/update-object-job`, {separateDocumentMediaSet: false, mediaTypes: {addMediaContentTypes: ["application/pdf"]}});
 expect(updated.separateDocumentMediaSet).toBe(false);
 expect(updated.exportMediaTypes).toEqual(["application/pdf"]);
 expect((await call("POST", `/ontologize/${created.rid}/kickoff-build`)).status).toBe("QUEUED");
 expect((await call("GET", `/ontologize/${created.rid}/build-info`)).status).toBe("QUEUED");
 expect((await call("POST", "/ontologize/kickoff-build-v2", {ontologizeJobRid: created.rid, reextractAllTexts: true})).reextractAllTexts).toBe(true);
 expect((await call("PUT", `/ontologize/${created.rid}/reset-media-sets`)).status).toBe("NOT_STARTED");
 expect((await call("PUT", `/ontologize/${created.rid}/update-extracted-texts`)).extractedTextsUpdatedAt).toBeString();
 expect((await call("PUT", "/ontologize/update-extracted-texts/ri.namespace.main.default")).extractedTextsUpdatedAt).toBeString();
 await call("DELETE", `/ontologize/${created.rid}/delete`);
 await call("DELETE", `/ontologize/${other.rid}/delete`);
 await call("GET", `/ontologize/object-job/${created.rid}`, {}, 404);
});
