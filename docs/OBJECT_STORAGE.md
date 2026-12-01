# Object storage and Product media

Private rental evidence reuses this storage port with a separate private bucket;
see [Admin confirmation](ADMIN_CONFIRMATION.md) for configuration and access rules.

## Architecture

```text
Catalog application/domain -> media metadata / repository port
Catalog Prisma read projection -> PublicMediaUrlResolver -> configured public URL
Storage callers -> ObjectStoragePort -> S3ObjectStorageAdapter -> S3-compatible provider
```

Business code does not know buckets, public domains or SDKs. Catalog repositories receive `PUBLIC_MEDIA_URL_RESOLVER` through DI; list, detail and media-command responses share the resolver. URL derivation is local and performs no HEAD/GET request. Storage mutation capabilities remain on the existing ObjectStoragePort; no unused private-document API was added.

## Persistence semantics

The schema deliberately retains `storageKey String?` and `url String` during legacy migration:

- With `storageKey`, the key is the canonical identity and API `url` is derived from configured publicBaseUrl. The stored `url` is retained as provenance, not as a serving fallback; it remains the original external URL for migrated records and is the canonical public URL returned by storage for direct uploads.
- Without `storageKey`, `url` is an external/legacy source and is returned unchanged.
- Product create and the existing add-media endpoint continue to accept external URLs. `POST /api/v1/admin/products/:id/media/upload` accepts one multipart image and stores a managed object. Upload writes the canonical public URL as the provenance value in `url` and the canonical object identity in `storageKey`; responses resolve `url` from the configured publicBaseUrl whenever a key exists. The media migration uploads first and updates only the key plus migration metadata; it never persists the generated public URL.

No schema migration or data rewrite is needed. Existing rows are preserved. Historical full provider URLs without a key remain legacy external URLs until explicitly migrated.

Changing the public domain changes responses without DB updates. Changing bucket/provider additionally requires moving objects under the same keys and configuring appropriate public serving; configuration alone does not copy objects or set bucket access policies.

## Configuration

Existing environment names remain unchanged. `configuration.ts` exposes one typed `objectStorage` object. Nest validation and standalone storage commands share `parseObjectStorageConfiguration`; runtime modules do not fall back to raw environment names.

```env
OBJECT_STORAGE_PROVIDER=s3
OBJECT_STORAGE_ENDPOINT=https://s3.example.com
OBJECT_STORAGE_REGION=auto
OBJECT_STORAGE_BUCKET=product-assets
OBJECT_STORAGE_ACCESS_KEY_ID=example-access-key
OBJECT_STORAGE_SECRET_ACCESS_KEY=example-secret-key
OBJECT_STORAGE_PUBLIC_BASE_URL=https://assets.example.com
OBJECT_STORAGE_OPERATION_TIMEOUT_MS=10000
OBJECT_STORAGE_CLEANUP_TIMEOUT_MS=3000
OBJECT_STORAGE_MAX_ATTEMPTS=2
```

The endpoint may be omitted for AWS S3; set the appropriate AWS region. Cloudflare R2 uses its S3-compatible account endpoint and region `auto`. MinIO also uses provider `s3`, not a different provider label.

All storage values may be omitted when storage is unused. A publicBaseUrl alone supports read-only URL resolution. Configuring bucket, endpoint or either credential activates upload validation: bucket, region, both credentials and publicBaseUrl must be present, in every environment including production. URLs must be valid HTTP(S) without credentials, query or fragment. Validation errors name fields without echoing values.

Missing storage mutation configuration rejects PUT/HEAD/DELETE rather than pretending an object is absent. Missing publicBaseUrl for a key-backed media read fails explicitly instead of generating a broken relative URL. Deployments serving internal media must configure publicBaseUrl even when uploads are disabled.

## Operation deadlines

Every S3-compatible PUT, GET, HEAD and DELETE is bounded by `OBJECT_STORAGE_OPERATION_TIMEOUT_MS` (default 10 seconds). The limit covers the complete SDK attempt sequence, including retries, and `GET` keeps its deadline until `transformToByteArray()` has finished consuming the response body. `OBJECT_STORAGE_MAX_ATTEMPTS` (default 2, range 1–5) bounds SDK retries inside that overall deadline.

Rental confirmation and settlement evidence cleanup uses `OBJECT_STORAGE_CLEANUP_TIMEOUT_MS` (default 3 seconds) through the port's `cleanup` operation purpose. On any outer failure, the service first re-reads the order: it deletes only when the exact evidence key is proven unreferenced. An unknown DB outcome or cleanup timeout retains the object and logs the cleanup failure, because timeout is not proof that an upload or delete did not commit.

## Keys and public access

Existing keys remain `shops/<normalized-shop-code>/products/<normalized-product-code>/<sha256>.<extension>`. Content hashes make retries stable, with HEAD-before-PUT and immutable caching. Keys contain neither provider hostname nor bucket nor credentials. Public URL resolution encodes each path segment independently, preserving slash separators.

The existing key scheme assumes normalized shop codes are distinct. Operators must preserve that invariant across shops; this cleanup does not rename existing keys. Public Product objects must contain no identity documents or secrets.

Product media uses public/CDN-safe access. Future identity/collateral documents require private objects, authorized/signed access and retention controls. None of that private-document infrastructure is implemented here.

## Managed product image upload

Admins with `catalog.manage` can upload one file through `POST /api/v1/admin/products/:id/media/upload` using `multipart/form-data`. The required file field is `file`; optional fields are `altText`, `isPrimary` (defaults to `false`) and `sortOrder` (defaults to `0`). The API accepts JPEG, PNG, GIF and WEBP after checking image signatures, rejects a declared MIME type that does not match the bytes, and caps uploads at 15 MiB. Product ownership is checked in the active shop before storage is written, and the existing serializable media command rechecks ownership before persisting the row.

New managed catalog uploads are decoded and re-encoded with Sharp before storage. The upload applies EXIF orientation and removes embedded metadata such as GPS coordinates and camera details. Animated GIF and WebP retain their frames and timing. Processing is bounded to 64 million input pixels and a 10-second processing timeout. The storage key hashes the re-encoded bytes. Upload intent replay continues to identify the original request bytes. Existing objects and external URLs require a separate inventory before any cleanup.

For staging verification, upload a synthetic catalog JPEG with orientation and GPS metadata, then check the downloaded object from the public media origin for correct orientation and removed metadata. Use a synthetic rental receipt to verify that the private bucket denies public access, the authorized Admin download serves `Cache-Control: private, no-store`, and an Admin session lacking evidence permission receives 403.

Admins with `catalog.manage` can also make an existing image the product's primary image through `PATCH /api/v1/admin/products/:id/media/:mediaId/primary`. The shop, product and media association are checked inside a serializable transaction; the transaction clears the old primary flag before setting the selected image, preserving the one-primary-image database constraint.

Each managed upload writes a fresh object key in the form
`shops/<shop>/products/<product>/<sha256>-<generation>.<extension>`.
The generation prevents cleanup of an earlier upload from deleting a newer object with the same bytes.
The API accepts an optional UUID `uploadIntentId`. For 24 hours, repeating the same
file and options with that ID replays the saved media record. A different payload
with the same ID returns a conflict. The idempotency result commits with the
media row. Existing content-addressed keys remain valid.

If persistence fails after storage succeeds, the service checks references and
attempts bounded cleanup of the object belonging to that upload. Removing
managed media performs the same reference check.
Cleanup failures are logged and leave the database operation intact. Upload
audit metadata records the key and media options.

No schema migration is needed: `ProductMedia.storageKey` already supports managed objects and is nullable for external legacy media.

## Maintenance commands

```bash
npm run media:sync-storage -- --dry-run --limit 10
npm run media:sync-storage -- --apply --limit 10
npm run object-storage:check
```

Sync remains dry-run by default, supports local cache/resume, bounded concurrency, download retry/backoff and MIME/hash validation. Upload completes before the DB update, outside any DB transaction. A rerun can reuse an uploaded object after a failed DB update. `--force` reprocesses the retained original source. No automatic deletion was added to archive/delete flows.

`object-storage:check` performs PUT/HEAD/DELETE against the configured bucket: it is a live mutation diagnostic, not an offline dry-run. It no longer prints any part of the access key. Run it only against an authorized target.

Current download implementation validates the 15 MB limit after buffering and keeps its timeout active through body consumption. The post-buffer size limit does not guarantee bounded streaming memory; changing the downloader is outside this boundary cleanup.

See [Storage CLI boundaries](STORAGE_CLI_BOUNDARIES.md) for verification and remaining limitations.
