# track-correlation

`server/services/track-correlation.ts` correlates point observations into tracks. it is a fossantir extension, no bundle calls it, so the shapes are our own. the matching logic is in `server/lib/track-correlation.ts` and the tests are in `server/test/track-correlation.test.ts`.

## endpoints

all routes live under `/track-correlation/api`.

- `POST /correlators` creates a correlator. the body takes `name`, `maxDistanceMeters` (default 500), `maxGapSeconds` (default 60), `maxSpeedMps` (default 0), the field names `latField`, `lonField`, `timeField` and `sensorField` (defaults `latitude`, `longitude`, `timestamp`, `sensor`) and an optional `streamViewRid`. with a stream view it reads every record already in the log, then subscribes to the stream so new records from the stream proxy are correlated as they arrive. an unknown view answers 404.
- `GET /correlators` and `GET /correlators/{rid}` describe correlators with observation, rejected and track counts. `DELETE /correlators/{rid}` unsubscribes and removes one.
- `POST /correlators/{rid}/observations` takes `{observations: [...]}` and answers the track id each observation joined, or null when it had no valid coordinates or time.
- `GET /correlators/{rid}/tracks` lists tracks as objects in the Ontology v2 page shape, with `__apiName: "Track"`, `__primaryKey`, first and last seen, point count, last position, path length, average speed and the sensors that saw it. `pageSize` and `pageToken` page the list.
- `GET /correlators/{rid}/tracks/{trackId}` returns one track object, and `.../observations` returns its points in time order.
- `GET /correlators/{rid}/tracks/{trackId}/timeseries/{latitude|longitude|speed}/points` returns `{data: [{time, value}]}`. speed is meters per second between consecutive points.

## matching

each observation is compared with every track. the anchor is the track point closest in time. a track is a candidate when the time difference is at most `maxGapSeconds` and the great circle distance is at most `maxDistanceMeters + maxSpeedMps * dt`. the nearest candidate wins, and with no candidate a new track starts. late observations are inserted in time order, so out of order delivery still builds the right path. this is a greedy nearest neighbour gate with no motion model, and it scans every track, so it suits small and medium track counts.

## limits

state is in memory and lost on restart. tracks are not registered as an ontology object type and their series are not written to the time series point store.
