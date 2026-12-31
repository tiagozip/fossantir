import { expect, test } from "bun:test";
import service from "../services/scheduler-suggestion";
import { call } from "./conjure-call";

const path = "/scheduler/api/scheduler-suggestion/suggest-cron-expression";
test("translate distinct schedule descriptions into validated Quartz expressions", async () => {
 const suggest = (description: string) => call(service,"POST",path,{description});
 expect(await (await suggest("weekdays at 4:20 pm")).json()).toEqual({cronExpression:"0 20 16 ? * MON-FRI"});
 expect(await (await suggest("every 10 minutes")).json()).toEqual({cronExpression:"0 0/10 * * * ?"});
 expect(await (await suggest("every 2 hours")).json()).toEqual({cronExpression:"0 0 0/2 * * ?"});
 expect(await (await suggest("monthly on day 15 at 9am")).json()).toEqual({cronExpression:"0 0 9 15 * ?"});
 expect(await (await suggest("weekends at 8:30 am")).json()).toEqual({cronExpression:"0 30 8 ? * SAT,SUN"});
 expect(await (await suggest("Mondays at 6 pm")).json()).toEqual({cronExpression:"0 0 18 ? * MON"});
 expect(await (await suggest(" daily at 12 am ")).json()).toEqual({cronExpression:"0 0 0 * * ?"});
 expect(await (await suggest("daily at 12 pm")).json()).toEqual({cronExpression:"0 0 12 * * ?"});
 expect((await suggest("daily at 25:00")).status).toBe(400);
 expect((await suggest("monthly on day 40")).status).toBe(400);
 expect((await call(service,"POST",path,{})).status).toBe(400);
});
