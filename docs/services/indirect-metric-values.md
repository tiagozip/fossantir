# IndirectMetricValueService

`/foundry-ml/api/metrics/indirect/v1/{bar-chart,image,legacy-chart,line-chart,time-series-chart}` resolves a `foundryDatasetFile` reference against an exact committed transaction in the existing dataset store. Chart files contain JSON objects in their client chart shape; the image operation returns the stored bytes as `application/octet-stream`. Missing or uncommitted files are not served. The handlers do not fetch remote resources.
