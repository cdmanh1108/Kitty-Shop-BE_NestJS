# Storefront API

The Web surface is mounted under `/api/v1/web`. It serves public-safe catalog,
availability and quote requests, plus signed-in storefront account flows.

## Security and ownership

- `ShopResolver` selects the deployment's active shop; browser headers cannot
  choose a shop.
- Public DTOs exclude internal cost, physical inventory IDs, warehouse
  locations, staff audit data, and operator notes.
- The browser never supplies authoritative price, deposit, shipping, or line
  totals. Quotes and orders resolve these on the server.
- Creating an order requires a signed-in account with a verified email. The
  account email is captured inside the booking transaction.

## Catalog and pricing

- `GET /api/v1/web/categories` lists active storefront categories.
- `GET /api/v1/web/products` and `/products/latest` return eligible products,
  variants, and primary media.
- `/products` accepts `pickupDate` and `returnDate` as a pair. Supply full
  timestamps with an explicit offset. Pickup must be at or after the current
  shop minute, return must follow pickup, and the shop's online duration cap
  applies. Availability, size and color must match the same variant before
  counting and paginating. Dated results include an optional
  `matchingVariantId`. Size and color on such rows describe that variant.
- `GET /api/v1/web/catalog/filters` returns eligible size/color choices.
- `GET /api/v1/web/products/:slug` returns the public product detail.
- `GET /api/v1/web/availability` checks a selected variant for a requested
  rental interval.
- `POST /api/v1/web/rental/quote` returns the authoritative quote, resolved
  from the shared cycle pricing policy.
- `GET /api/v1/web/policies` publishes storefront terms and current rental
  policy.

Rental periods use full date-time values with an explicit timezone offset.
The storefront displays Vietnam time (`+07:00`) and can send the same
instants in UTC (`Z`). Date-only requests are rejected.
Rental selection identifies a variant; if `productId` is also supplied, the
backend verifies it is the selected variant's parent. Duplicate variant lines
are merged before pricing and allocation.

Availability uses the same physical inventory and reservation rules as the
quote. A period can begin when a previous reservation ends. An active item
still out with a renter remains unavailable until released. Product detail
rechecks the quote, and checkout revalidates availability in its write
transaction.

Deploy the backend before the Web storefront so dated requests are accepted
when the filter becomes visible. The change requires no migration or new
environment variables. On staging, apply a date range on `/thue-do`, open a
matched product, and verify its selected variant and quote. With a cart on a
different schedule, verify that selecting an item leaves the cart dates
intact until the customer chooses how to proceed.

A local PostgreSQL 17 fixture with 300 products, 898 physical items, and
450 overlapping `HELD` allocations returned 300 undated and 150 dated
results in the pagination totals. Across 30 warm requests per mode at
20 rows per page, the end-to-end API p50/p95 were 15/18 ms undated and
23/29 ms dated. These figures describe a serial loopback benchmark.

## Orders and accounts

- `POST /api/v1/web/rental-orders` creates an order from a verified signed-in
  account. It requires an `Idempotency-Key` and revalidates eligibility,
  entitlement, and physical availability in the booking transaction.
- `/api/v1/web/account/rental-orders` provides signed-in order history and
  account-owned order details/actions.
- `/api/v1/web/auth/*` handles email registration, verification, sign-in,
  refresh, profile, and logout. Refresh credentials are HttpOnly cookies.
- `/api/v1/web/cart` and `/api/v1/web/favorites/*` are account-owned. Guest cart
  state stays in the browser and is not merged into the account cart.

## OpenAPI

Swagger UI is at `/docs/web`; JSON is at `/docs/web-json` and
`generated/openapi-web.json`. The storefront syncs generated types from the Web
contract rather than the Admin contract. See [API architecture](API_ARCHITECTURE.md).
