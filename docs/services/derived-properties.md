# Derived properties

`DerivedPropertiesService` is implemented at the three `/ai-fde/api/derivedProperties` routes used by the bundled delegation client. It translates the service's object-set and property identifier unions into the existing object-set engine rather than maintaining another object store.

`objects/load` resolves supplied object locators through ontology objects and evaluates keyed calculated properties. Arithmetic calculations support add, subtract, multiply, divide, negate and absolute with dependency and cycle checks. Linked property and linked aggregation definitions traverse the existing ontology link definitions and can compute count, cardinality, sum, average, minimum and maximum.

`objectSets/objects` pages and sorts the translated set, returning locators, total results and a continuation token. `objectSets/aggregate` computes metrics and nested exact-value buckets from real object rows, including key and metric ordering. Local calculation and aggregation bounds reject oversized, cyclic or unsupported requests instead of returning partial canned data. The exact response unions are inferred from the converters in the client bundle; there is no captured API body.

`server/test/derived-properties.test.ts` verifies locator loading with a calculated value, object-set pagination, count/average metrics and ordered buckets. The operation tracer records PostgreSQL reads for all three routes.
