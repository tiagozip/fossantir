# marketplace store search

the store side of `searchMarketplaceProducts` lives in `server/services/marketplace-data.ts`. the resolver keeps its name and argument shape, so the gateway and the existing routes are unchanged.

## search arguments

- `filter.type` is `AND` by default. `OR` matches a listing when any clause matches.
- clause fields: `marketplaceRids`, `productStatus`, `tags`, `isFeatured`, and `productMetadataQuery`. each tag is `{category, tag}`, and the category is optional.
- `productMetadataQuery` splits on non-alphanumeric characters. every token must match the name, a tag or the description. a token that matches the name scores 5, a name substring 3, a tag exact match 3, a tag substring 2, and a description substring 1.
- `sort.field` is `NAME`, `POPULARITY`, `RECENCY`, `RATING` or `RELEVANCE`. with a text query and no sort, results rank by `RELEVANCE`. otherwise they sort by name.
- `sort.direction` is `ASCENDING` or `DESCENDING`. the default is ascending for `NAME` and descending for the other fields. the client only sends `NAME` in the bundle, so the other field names are ours.
- `pageSize` defaults to 25 and caps at 100. `pageToken` is the offset as a string, and `nextPageToken` is `null` on the last page.

## aggregates

`aggregates.marketplaceCounts` groups matches by marketplace with `productCount`. `aggregates.facets` holds `tags` (`{category, tag, count}`), `statuses` (`{status, count}`) and `featuredCount`. facets count the full match set, before paging.

## listing state

- `installationCount` goes up through `recordMarketplaceInstall(productId)`. nothing calls it yet, so `marketplace-install.ts` needs to call it for popularity sort to reflect real installs.
- `rating` is `{average, count}`, rounded to two decimals. `rateMarketplaceProduct(productId, userId, rating)` takes an integer from 1 to 5 and keeps one rating per user.
- `setMarketplaceProductFeatured(productId, featured)` sets `attributes.isFeatured`.

all three write through `persistentMap` in the `marketplace-data` namespace under the `listings` key. the snapshot is `{installationCount, isFeatured, ratings}` per listing id, and the module applies it on load. ratings are kept per user in memory and never returned on the listing.

## open items

- no route calls the rating or featured setters yet.
- the gateway overwrites `installationCount` with `installationsOf(product.id).length`, so the number a client sees can differ from the counter the popularity sort reads.
