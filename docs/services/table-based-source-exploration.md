# TableBasedSourceExplorationService

`get-tables` and its v2 result variant enumerate the table locators held in the source configuration and registered batch extracts. `preview-table` reads the matching table's rows, infers columns and honors `maxRows`; both metadata variants return columns for requested locators. Sources can embed small local table rows or use the configured extract runner connector. Tables not present in a source return a not-found error rather than fictitious sample rows.
