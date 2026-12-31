# logic block runtime

`server/services/_logic-execution.ts` runs an AIP Logic function: a list of transforms, each with a `transformId` and named arguments, where later transforms read earlier outputs through `transformOutput` values. This note covers the block types added on top of `inlineStringFormat`, `literalIdentity`, `llmCompletionToLiteral` and grouped transforms.

## blocks

Ids that the client already ships (`createObjectSet`, `filterObjectSet`, `objectSetSize`, `objectSetToList`, `getOnlyObjectFromObjectSet`, `readObjectProperty`, `computableLiteralConditional`, `mapLiteralElements`, `mapObjectElements`, `llmToLiteral`) keep their client names. The client has no transform for applying an action, running a function, formatting a template or a lazy if/else, so `applyAction`, `executeFunction`, `loadObjects`, `formatTemplate`, `compareLiterals` and `conditionalBlock` are fossantir ids. Argument shapes for the client ids are inferred, since the bundle only shows the ids and argument names.

| block | arguments | output |
| --- | --- | --- |
| `loadObjects` | `objectType`, `filters?`, `limit?` | list of objects |
| `createObjectSet` | `objectType` | lazy object set |
| `filterObjectSet` | `objectSet`, `conditions` | lazy object set |
| `objectSetToList` | `objectSet`, `limit?` | list of objects |
| `objectSetSize` | `objectSet` | number |
| `getOnlyObjectFromObjectSet` | `objectSet` | one object, fails unless exactly one |
| `readObjectProperty` | `object`, `property` | property value |
| `llmCompletionToLiteral` | `model`, `prompts`, `userQuery?`, `outputType?`, `allowCorrections?` | string, or json when `outputType` is set |
| `applyAction` | `actionTypeRid`, `parameters?` | `{ actionRid }` |
| `executeFunction` | `functionRid`, `version?`, `parameters?` | the function return value |
| `formatTemplate` | `template`, `values?` | string, `{{a.b}}` placeholders |
| `compareLiterals` | `left`, `operator`, `right?` | boolean |
| `computableLiteralConditional` | `conditions`, `values`, `defaultValue?` | first value whose condition is true |
| `conditionalBlock` | `condition`, `thenBlock`, `elseBlock?` | `lambdaOutput` of the branch that ran |
| `mapLiteralElements` | `elements` (list or object set), `lambdaFunction` | list of `lambdaOutput` per element |

A filter is a struct `{ property, operator, value }`. Operators: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `contains`, `in`, `startsWith`, `isNull`, `notNull`. Numeric strings compare as numbers.

## values and binding

New value types: `number`, `boolean`, `json` (all `{ value }`), `struct` (a `composite` of type `struct` with `fields`), `lambda` and `objectSet`. `reference` and `transformOutput` accept an optional `path` that reads into objects and structs, so `{ type: "reference", reference: { parameterId: "order", path: ["properties", "customer"] } }` reads a property of the loop element.

Lambdas use the client wire shape: `argumentBindings` maps `element` and `index` to a `userDefinedParameterId`, `outputBindings` maps an inner output to `lambdaOuterParameterId` (`lambdaOutput`), and `transforms` is the body. Each iteration gets its own copy of the value table, so body outputs do not leak between iterations or out of the loop.

`outputType` on the llm block is a json schema subset: `string`, `number`, `integer`, `boolean`, `array` with `items`, `object` with `properties` and `required`, and `enum`. The block asks for json, parses it (plain, fenced, or the first json span), validates it, and retries once with the rejection reason unless `allowCorrections` is false. The real client encodes `outputType` as a type parameter whose wire form is not mapped yet.

## trace and failures

`executeLogic` returns `trace` and `usage` next to `type`. Each trace entry has `transformId`, `blockType`, `depth`, `parent` and `iteration` for blocks inside a loop or branch, `status` (`success`, `failed`, `skipped`), `startedAt`, `durationMs`, resolved `inputs`, `output`, `error` and, for llm blocks, `tokens`. `usage` sums tokens over the run.

Once any block has failed, llm, action, function and loop blocks are skipped, so a failure never lets a later side effect run. A failure inside a loop body or branch stops the loop and marks the loop or branch block failed too. The result stays `notExecutable` with per-block errors under `checkError.transforms`, which is what `function-executor` and `eddie` already read.

## host

External work goes through `LogicHost` (`complete`, `loadObjects`, `applyAction`, `executeFunction`, optional `findModel`), passed as the fourth argument of `executeLogic`. The default host calls the object set service, `objects-writeback` actions and `function-executor` in process and the configured llm provider, so a logic run writes real objects. Tests pass an in memory host and point the llm at the fake provider. `loadObjects` in the default host reads up to 10000 rows of the type and filters them in process.

## not done

- block definitions in `logicTransforms` use plain literal parameters, so the editor shows them but does not offer typed pickers
- `mapLiteralElements` runs sequentially and ignores `iterationMode`
- scenarios and `tryCatch` are not implemented
- `objectSetSearchAround`, `unionObjectSets` and the other set blocks are still missing
