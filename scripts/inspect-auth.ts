import { SQL } from 'bun';

const db = new SQL('postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_wf_r3_checkpoints_1');
console.log(await db`select username, is_admin from users order by username`);
console.log(await db`select count(*)::int as n from password_credentials`);
await db.close();
