# rosetta content

Five content operations under `/documentation/api` now read and write PostgreSQL through the existing kv helpers. `/publish` atomically replaces named products and optionally the general page list. Its local publication format is `{products: [{productId, title, description?, pages: [{reference, title, content, section?}], errors?, services?: [{serviceId, title, definition}]}], general?: [...]}`. Publishing and deleting custom products require an administrator.

Product/general GETs return the page title and `contentAsHtml`; Conjure GET returns the published definition. Custom deletion removes the product, its pages and its service definitions. Invalid publications leave existing state intact. Page and service lookup return specific Conjure not-found errors rather than falling into AIP documentation handling.

The bridge contracts and the `contentAsHtml` consumer were inferred from `00fc584c…js`; no content API body exists in `server/captured`. The publication body is a local format because the corpus contains the generated client but no publishing caller. This does not build documentation from a repository or interpret a Conjure definition.

The publication test uses router dispatch for all five operations, including the lookup failures after deletion.
