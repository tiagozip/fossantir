# DetailedSecurityPolicyService

`POST /objects-data-funnel/api/detailed-security-policy/current` and `/ai-fde/api/detailed-security-policy/current` accept `{objectTypes: [{rid, ref}]}` and return `{policies: [{objectType, policy}]}` from the persisted row-level policy store, falling back to the backing dataset policy when an object type has none attached directly. The contract test exercises both endpoint bases, including the `aiFdeApi` operation, and checks the direct policy, dataset fallback, and missing-policy result.
