# Legacy multipass group AUM rules

`/control-panel/api/multipass-group-aum-rules/providers/{providerRid}` lists rules for an authentication provider, and `DELETE .../rules/{ruleRid}` removes one. We keep no separate rule table: each entry in an OIDC provider's `groupMapping` (claim value to group id, stored in `auth_providers.config`) is shown as one rule whose `rule.claimValue` uses the provider's `groupsClaim`, so deleting a rule removes that mapping and changes which groups sign-in grants. The response is `{storedRules: {[ruleRid]: {groupName, rule}}}`, where `rule` is JSON text, matching the control panel's rendering and deletion calls.

The router contract test uses an encoded slash in the claim value and verifies that deleting that rule leaves the other mapping intact.
