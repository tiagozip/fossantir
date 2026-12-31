# marketplace

`server/services/marketplace.ts` (store and product reads), `server/services/marketplace-data.ts` (demo catalog and GraphQL resolvers), `server/services/marketplace-install.ts` (installation jobs). prefix `/marketplace/api`.

## product versions and packaged outputs

every product version has a `versionId` that is unique across the catalog. products with an install package use `<product id>-1`, the rest keep `1`. `customer-orders` now ships a package with the `customers`, `products` and `orders` datasets, so its version id is `customer-orders-1`.

the client marks a product "no longer compatible with Marketplace" when `latestVersion.shapes.outputShapes` is empty. the check is `Ir` in the `e1f27e40` bundle. each dataset in an install package becomes one output shape:

- `__typename: "MarketplaceOutputShape_CompassResource"`
- `id` and `about.fallbackTitle` set to the dataset name
- `compassResourceType: "DATASET"`

the enum casing follows the other `DATASET` values in the bundles. the client only checks that the list is non-empty for the banner, so the exact casing has not been exercised beyond that.

## productMetadata

`GET /installation-app-service/installable/{marketplaceRid}/product/version/{productVersionId}/productMetadata` looks up the product by store rid and version id and returns:

```
{ "metadata": { "productVersionId", "displayVersion", "activeRecalls": {}, "releaseChannels": ["RELEASE"] } }
```

the client reads `metadata.activeRecalls` with `Object.values`, maps `metadata.releaseChannels` through its release channel mapper, and reads `metadata.productVersionId` and `metadata.displayVersion`. unknown versions return a 404 with `MarketplaceProduct:VersionNotFound`.

## verified

- headless chromium on `/workspace/marketplace/store/ri.marketplace.main.marketplace.demo/product/customer-orders/latest` no longer shows the incompatibility banner, and the request above returns 200.
- `server/test/marketplace.test.ts` covers the version id and the 200 and 404 cases of productMetadata.

## not working

the install modal (`ShoppingCartConfigureInstallationModal`, lazy chunk `73f130c2764641729b3406cc6eb26e38584cecea894385c9b72659b23824eebc.js`) is not in the corpus. the on-demand chunk fetch returns 401 upstream, so "Create installation job draft" shows "An error occurred" locally. the location picker stays unverified until that chunk arrives.

## block installation jobs

`GET /marketplace/api/block-installation/v2/jobs` returns `{jobs}` where each job carries its `rid`. `POST /marketplace/api/block-installation/v2/jobs/batchGet` takes `{jobRids}` and returns `{jobs: {<rid>: job}}`, the shape `/workspace/foundry-rules` reads. unknown rids are left out.

Pipeline publication checks run the Pipeline Builder buildability engine and use the existing block-version store for both publication variants. Success shape for publication is inferred.
