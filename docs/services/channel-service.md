# channel service

The inventoried `ChannelResolutionService` v1 path is also mounted at `/ai-fde/api/resolution/v1/root-objects-from-series`. This compatibility route delegates to the existing series-to-parent engine; `server/test/time-series-seed.test.ts` verifies a real seeded series resolves to its customer and an unknown series resolves empty. The operation inventory's `aiFdeApi` assignment is unresolved, unlike the resolved v2/v3 channel-service assignments.

`channelServiceApi` uses `/channel-service/api`. the service reads `byRid` from the shared store to validate an optional `owningRid`. unknown owners receive a Conjure-style HTTP 404.

## channels

a channel is a numeric property (`INTEGER`, `LONG`, `SHORT`, `DOUBLE`, `FLOAT`, `DECIMAL`) of a dataset-backed object type, as listed by `objectTypes()` in `phonograph2-objects.ts`. the primary key and any property used as a link key in `linkTypeDefs` are excluded. the channel id is the property name. every channel is a `constant` channel, and resolves to a `constantNumericChannelResolution` holding the property value of the object. empty and non-numeric cells are skipped, so an object only resolves the channels it has values for. an object id is `ri.phonograph2-objects.main.object.<typeId>.<primaryKey>`.

## series channels

a series object type is configured through the ontology, the way the Quiver client detects it. no catalog is involved. `POST /ontology-metadata/api/ontology/v2/modify` stores the `typeClasses` of every `propertyTypes` entry on an updated object type (`objectTypeEdit.properties.<id>.typeClasses`), and `bulkLoadEntities` returns them. a type is a series type when it has properties with typeClasses `{kind: "timeseries", name: "timeseries_measure"}` (or `timeseries_sensor_type`) and `timeseries_root_object_id`. `timeseries_id` is optional and defaults to the primary key. a link type created through `modify` keeps the `typeClasses` of both link sides, and the series type is linked to its root type by a one-to-many link whose many side key is the root id property. when several links qualify, the one whose many-to-one side has typeClass `{kind: "hierarchy", name: "parent"}` wins.

for each root object the series rows with `root_object_id` equal to its primary key form its series channels. the channel id is the measure value (first series row wins for a duplicate measure). a series channel is listed in channel metadata as `{type: "series", series: {channelId, isEnum: false}}`, and resolves to `seriesChannelResolutionV2` with a `legacySeriesChannelResolution` (`seriesObjectTypeId`, `seriesId`, `isEnum: false`, `seriesObjectRid`). a constant numeric property with the same channel id takes precedence.

root-objects-from-series inverts this: the v3 route answers `rootObjectResolution` entries of `{channel, rootObjectId: {objectTypeRid, objectPrimaryKey}}`, where the primary key is typed from the root type schema (string, integer, long or double). the v1 and v2 routes read `seriesObjectsMap` (a name to locator map) and answer a `seriesToRootObjects` map of name to the same entry array. an unknown, unconfigured or unlinked series object resolves to an empty array.

## branches

the `branch` query argument accepts a branch id or a branch rid (`ri.branch-service.main.branch.<dataset rid dashed>-<name>`). each object type reads its dataset along that branch, then along the parent branches, then master, taking the first branch that has committed csv files and its schema. an unknown branch falls back to master. a virtual dataset has only master and is read through the planner: root and series rows are pushed-down `eq` lookups and the series channel list is a distinct query, so every row of the connection is visible. see `docs/data/data-layer.md`.

## endpoints

| method | relative path | response |
| --- | --- | --- |
| GET | `/metadata/v1/channels` | `channelsByRootObjectType`, keyed by requested `rootObjectTypeIds`, listing `constant` channels followed by `series` channels with `isTruncated: false` (capped at 1000). unknown types return no channels |
| POST | `/metadata/v1/channels` | `objectChannelMetadata`, one entry per requested `rootObjects` in request order, preserving `rootObject`. `channels` lists the channels the object has values for, and `failures` is empty. the primary key is read from the first `objectPrimaryKey` value, typed or plain |
| GET | `/metadata/v1/root-objects` | `rootObjectTypeIds` of the object types that have at least one channel |
| POST | `/resolution/v1/objects` and `/v2/objects` | `resolutions` keyed by `rootObjectIds` then `channelIds`. missing objects and channels are omitted |
| POST | `/resolution/v1/object-set` and `/v2/object-set-v2` | the same `resolutions` map (constant and series channels) for every object in the set. the set is `objectSet` in the body or a stored temporary set named by `objectSetRid`, compiled by `object-set-service.ts` |
| POST | `/resolution/v1/root-objects-from-series` and `/v2/...` | `seriesToRootObjects` map of `seriesObjectsMap` names to `{channel, rootObjectId}` arrays |
| POST | `/resolution/v3/root-objects-from-series` | `seriesToRootObjects` array, one entry per supplied series locator, with a `rootObjectResolution` union listing `{channel, rootObjectId}` |

bodies without `rootObjects` (metadata), `channelIds` or `rootObjectIds` (objects), `channelIds` (object sets) or `seriesObjects` (v3) receive HTTP 400.

## evidence and limits

the Conjure tables name `ChannelMetadataService`, `ChannelResolutionService`, `ChannelResolutionServiceV2`, and `ChannelResolutionServiceV3`. the method, path, query arguments `owningRid` and `branch`, and metadata query argument `rootObjectTypeIds` survive in the bundles. the object resolution request and the `constantNumericChannelResolution` union come from the Quiver channel client. no captured responses exist for this prefix. the object-set request shape and the root metadata response are inferred, because no consuming call was found.

the demo seed configures the `events` object type as a series type (`event_id` → `timeseries_id`, `customer_id` → `timeseries_root_object_id`, `event_type` → `timeseries_measure`) and tags the `customer-events` link one-side with the `hierarchy`/`parent` typeClass, so a fresh instance already exposes every customer's events as series channels (`page_view`, `search`, `purchase`, ...) with no manual `ontology/v2/modify` call. any other object type still has no series channel until its properties carry the timeseries typeClasses. the `defaultTdpChannelResolution` union (`timeDependentPropertyV2Config`) is never returned, since the ontology has no time dependent property type. the object-set request shape is inferred: the 38 bundles that carry `resolveObjectSetChannels` only delegate it, and none builds the request, so `objectSet` or an `objectSetRid` in the body is a guess. a set resolves at most 10000 objects (the `objectRidsOfDefinition` limit). the bundles hold only query methods (`getChannelMetadata`, `getChannelMetadataForObjects`, `getRootObjectMetadata`, `resolveObjectChannels`, `resolveObjectSetChannels`, `resolveRootObjectsFromSeries`) for the four channel services, so there is no write contract to implement and no persistent channel record.

`server/test/channel-service.test.ts` covers the constant routes with a two-branch dataset, `server/test/channel-service-series.test.ts` covers the series routes on a turbine and sensor pair configured through `ontology/v2/modify`, `server/test/virtual-dataset-objects.test.ts` resolves constants and series on a 12,000 row SQLite virtual dataset, and `server/test/time-series-seed.test.ts` proves the seeded `events` → `customers` series type resolves on the demo data (customer channels, per-object resolution, and series-to-root inversion). against a running server the same setup on flights (series) and airports (root) returned `seriesChannelResolutionV2` for airports and mapped a flight back to its airport. in a browser session, the routes returned orders quantity and unit price and flights delay values with the Quiver app loaded. Quiver does not call the service from the object cards used.
