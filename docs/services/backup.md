# Object edit backups

Deleting object edit history saves each removed record in PostgreSQL under `object-backups`. `GET /backup/{backupId}`, `POST /backup/backups` and `POST /backup/extend` on Objects Data Funnel and the ai-fde compatibility base read, filter, paginate and extend those backups. Extending requires a valid timestamp later than the current expiration.
