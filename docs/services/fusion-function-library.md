# fusion function library

`server/lib/fusion-functions.ts` holds the core namespace that `GET /fusion/api/namespaces` returns. the client reads it to build the function list and autocomplete, and `server/lib/fusion-engine.ts` checks the namespace identifier before it dispatches a function.

## what is registered

the core namespace lists 76 functions. the original 23 are SUM, AVERAGE, COUNT, COUNTA, MIN, MAX, IF, VLOOKUP, LOOKUP and its array, distinct, sorted and dropdown variants, ARRAY_GET_AT, CONCAT, ROUND, ABS, LEN, UPPER, LOWER, AND, OR and NOT. this pass adds 53 more across lookup (HLOOKUP, XLOOKUP, INDEX, MATCH, CHOOSE), conditional aggregates (SUMIF, SUMIFS, COUNTIF, COUNTIFS, AVERAGEIF, MAXIFS, MINIFS), logic (IFS, SWITCH, IFERROR, XOR), text (LEFT, RIGHT, MID, FIND, SEARCH, SUBSTITUTE, REPLACE, TEXTJOIN, TEXT, TRIM, PROPER), dates (DATE, EDATE, EOMONTH, NETWORKDAYS, WORKDAY, DATEDIF, WEEKNUM, YEARFRAC), statistics (ROUNDUP, MOD, POWER, SUMPRODUCT, MEDIAN, STDEV, VAR, PERCENTILE, QUARTILE, RANK, LARGE, SMALL) and finance (PMT, FV, PV, NPV, IRR, RATE).

identifiers are the name lowercased with underscores turned into hyphens, such as `averageif` and `lookup-array`. argument types are `RANGE`, `NUMBER`, `STRING` or `ANY`, following the existing entries.

## how they evaluate

every registered function has a case in `callFunction` in `fusion-engine.ts`. IFS, SWITCH and IFERROR evaluate their arguments lazily like IF, and IFERROR only catches formula errors. dates are Excel serial numbers counted from 1899-12-30, and a date string such as `2024-01-31` is parsed into one. criteria strings in the *IF and *IFS functions accept `=`, `<>`, `<`, `<=`, `>`, `>=` and the `*` and `?` wildcards. TEXT handles `0.00`, `#,##0`, percent and `yyyy-mm-dd` style formats only. IRR and RATE use Newton's method and fail with `#NUM!` when they do not converge in 100 steps.

the registry test is `server/test/fusion-function-library.test.ts`. it checks that every listed name is present, that names are unique, that identifiers follow the hyphen rule and that signatures use known types. `server/test/fusion.test.ts` evaluates each new function once in a sheet and checks the result against the value Excel gives for the same inputs.
