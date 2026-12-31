# discovered network policies

`GET /network-policies/discovered/{enrollmentRid}` runs under `/connectivity-config/api` (the bundle's client) and `/ai-fde/api` (compatibility). It returns the approved, non-revoked policies for that enrollment from the existing network policy store. It does not scan the network or modify policies.
