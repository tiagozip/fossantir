# ontology-v2-timeseries

prefix `/api/v2/ontologies`. file `server/services/ontology-v2-timeseries.ts`, tests in `server/test/ontology-v2-timeseries.test.ts`.

this serves the OSDK time series property routes. an object type with a time series property stores a series id as the property value. the handler reads the object, takes that series id, and reads points from the point store.

## endpoints

all paths sit under `/{ontology}/objects/{type}/{pk}/timeseries/{property}/`.

- `GET firstPoint`: the earliest point as `{time, value}`, or 204 when the series is empty
- `GET lastPoint`: the latest point as `{time, value}`, or 204 when the series is empty
- `GET latestValue`: same answer as `lastPoint`
- `POST streamPoints`: newline-delimited `{time, value}` objects for the requested range, ascending
- `POST streamValues`: same stream as `streamPoints`, which the client treats as the same shape

the request and point shapes come from the OSDK snippets in the bundles (`rg -l 'timeseries/{{property}}/streamPoints' bundles/frontend`) and the Conjure paths next to them.

## range

the `range` body field follows the client builder.

- absolute: `{type: "absolute", startTime, endTime}` with ISO strings. a missing start is the epoch, a missing end is open.
- relative: `{type: "relative", startTime?, endTime?}` where each bound is `{when: "BEFORE" | "AFTER", value, unit}`. a missing end is now. a missing start is now.
- units: `MILLISECONDS`, `SECONDS`, `MINUTES`, `HOURS`, `DAYS`, `WEEKS`, `MONTHS`, `YEARS`. months and years use calendar arithmetic in UTC.
- no range at all returns the whole series.

the window is half open, `[from, to)`.

a malformed range answers 400 `Default:InvalidArgument`.

## the point store

`lib/ts-points.ts` is owned by another item. this service imports it lazily, so the server still boots while the file is missing. the contract it expects:

- `TsPoint = {t: number; v: number | string}` with `t` in epoch milliseconds
- `getPoints(seriesId, fromMs, toMs, limit?)` returns points ascending over `[fromMs, toMs)`
- `firstPoint(seriesId)` and `lastPoint(seriesId)` return one point or undefined

the handler takes its store and its object reader through `createOntologyTimeseries`, so the tests run on an in-memory fake.

## inferred behavior

the bundles do not show these answers, so they are choices and not verified against Foundry.

- an object that does not exist answers 404 `Ontology:ObjectNotFound`
- a property with an empty value answers 404 `Ontology:PropertyNotFound`
- an empty series answers 204 on the point reads and an empty 200 stream on the range reads
- the stream is built in one response, not chunked
- the ontology segment is not checked, since the store holds one ontology

the object reader looks the object up in the phonograph2 dataset rows by type id or rid and by primary key.
