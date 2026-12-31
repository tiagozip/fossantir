# pipeline builder expression library

file: `server/lib/pbx-expressions.ts`. it compiles an expression tree into one duckdb sql expression and reports the result type. it targets the same duckdb engine as `server/query/executor.ts` and does not touch it. nothing calls it yet, the pipeline executor can use it when it grows past its own transform format.

## api

- `compileExpression(expr, columns)` returns `{ sql, type, kind }`. `columns` is `{ name: type }` or `[{ name, type }]`. every failure throws `ExprError` at compile time, so bad trees never reach duckdb.
- `functionCatalog()` returns every function as `{ name, category, kind, args, returns, deterministic, aliasOf? }`. each arg is `{ name, type, optional, variadic, literal }`. `returns` is a concrete type or an inference token such as `same`, `common`, `element` or `widen`.
- `col`, `lit` and `call` build trees. `normalizeType`, `duckType` and `javaPatternToStrftime` are exported for callers that need them.

## tree shape

the bundles only contain the client side of the function list, and the argument names come from the backend, so the tree here is our own. the node types follow the client's `column`, `literal` and `columnExpression` split.

```json
{ "type": "column", "columnName": "s" }
{ "type": "literal", "value": "x", "dataType": "date" }
{ "type": "columnExpression", "expressionId": "regexExtract", "arguments": { "value": {}, "pattern": "(\\d+)", "group": 1 } }
{ "type": "case", "branches": [{ "when": {}, "result": {} }], "else": {} }
```

- `arguments` is an array or an object keyed by the catalog arg names. a variadic arg takes an array under its name.
- a raw string, number, boolean, null or array in an argument position is a literal. objects with a string `type` are nodes.
- `window` on a node is `{ partitionBy, orderBy: [{ expression, direction, nulls }], frame: { unit, start, end } }`. a bound is `unboundedPreceding`, `currentRow`, `unboundedFollowing`, `{ preceding: n }` or `{ following: n }`.

## coverage

303 catalog names, 282 distinct functions plus 21 aliases of client ids such as `toLowerCase`, `getYear` and `joinArray`. string 48, math 51, datetime 49, array 34, aggregate 31, window 16, struct and map 14, casting 14, regex 11, null 10, comparison 10, boolean 6, hashing 6, conditional 3.

kinds: `scalar`, `aggregate` (also valid with a `window`), `window` (needs a `window`, rank and lag style ones need an ordering), and `generator` (`explode`, `explodeOuter`).

## semantics we picked

- null propagates through every scalar function. `concat` returns null if any input is null, `concatWs`, `coalesce`, `greatest` and `least` skip nulls.
- `cast` and the `toX` functions return null when the value does not parse. `castStrict` raises a duckdb conversion error. a string with a fraction cast to an integer rounds, because duckdb does.
- `divide` always returns a double and null for a zero divisor. `mod` and `intDivide` return null for zero. `add`, `subtract` and `multiply` widen integers to long so they cannot overflow at 32 bits.
- `regexExtract` returns null when the pattern does not match. `regexMatch` is a full match, `regexFind` searches. replacement groups use duckdb's `\1`.
- date patterns are java style (`yyyy-MM-dd HH:mm:ss`) and must be literals. `dayOfWeek` is iso, monday is 1. `datediff(end, start)` counts days. `monthsBetween` counts whole months.
- `arrayPosition` returns 0 when the element is missing. `arrayDistinct` keeps first occurrences and drops nulls. `arrayRange` includes both ends. array positions are 1 based.
- `collectList` and `collectSet` skip nulls.
- literal only args (formats, units, patterns of `getStructField`, type names of `cast`) are validated against a whitelist or quoted, so no user string is spliced into sql unescaped.
- aggregates, windows and generators cannot be nested inside another function's arguments.

## tests

`server/test/pbx-expression-library.test.ts` runs every catalog function against fixed rows in an in-memory duckdb, checks the declared result type against `typeof()`, covers null rows, cast failures, argument binding, compile errors and window frames, and fails if a catalog function has no executed case.
