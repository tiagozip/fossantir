import type { Service } from "../router";
import actions from "./actions";

const prefix = "/ontology-metadata/api/actions";

export default {
 name: "ontology-action-types",
 prefix,
 handle: (ctx) => actions.handle({ ...ctx, path: `${actions.prefix}/actions${ctx.path.slice(prefix.length)}` }),
} satisfies Service;
