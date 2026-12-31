# MediaSchemaService

`POST /mio/api/media-schema/valid-input-formats` accepts a media-schema union and returns an array of compatible input schema unions. The media-set editor in the client uses this array for the additional-input-format selector. The result is computed from the bundled format catalogs; tiled targets use the compatibility map in bundle module `339932` (for example, COG accepts COG and TIFF, while NITF accepts only NITF). Unknown families return an empty list, and a missing discriminator returns 400. No captured response is available.

`server/test/mio-media-schema.test.ts` checks distinct catalog results for different media families and tiled targets, plus an invalid request.
