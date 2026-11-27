import { cyclePricingSnapshot } from './fixtures/rental-pricing.fixture';
import { rentalPolicies } from './fixtures/rental-policy.fixture';
import { ConfiguredPublicMediaUrlResolver } from '../src/common/storage/public-url.resolver';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/database/prisma/prisma.service';
import { PrismaRentalRepository } from '../src/modules/rentals/infrastructure/prisma-rental.repository';
import { PrismaCatalogRepository } from '../src/modules/catalog/infrastructure/prisma-catalog.repository';
import {
  toBookableVariant,
  bookableVariantInclude,
} from '../src/modules/rentals/infrastructure/rental-prisma.mapper';
import { availableInventoryWhere } from '../src/modules/rentals/infrastructure/rental-availability.query';
import { RentalOverlapError } from '../src/modules/rentals/domain/rental-errors';
import { CatalogInvariantError } from '../src/modules/catalog/domain/catalog-errors';

const now = new Date('2026-09-11T01:30:00Z');
function variant(): NonNullable<Parameters<typeof toBookableVariant>[0]> {
  return {
    id: 'variant',
    shopId: 'shop',
    productId: 'product',
    variantCode: 'BB-01',
    sizeId: null,
    colorId: null,
    depositAmountOverride: null,
    status: 'ACTIVE',
    metadata: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    size: null,
    color: null,
    inventoryItems: [],
    product: {
      freeAccessoryLimit: 1,
      allowFreeAccessory: false,
      id: 'product',
      shopId: 'shop',
      categoryId: 'category',
      code: 'BB',
      name: 'Ba ba',
      slug: 'ba-ba',
      description: null,
      rentalPriceOverride: null,
      defaultDepositAmount: new Prisma.Decimal(300000),
      replacementValue: null,
      facebookPostUrl: null,
      currency: 'VND',
      status: 'ACTIVE',
      isRentable: true,
      isPublic: true,
      metadata: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    },
  };
}

describe('persistence mapping and availability', () => {
  it('preserves missing variants and resolves the current deposit precedence', () => {
    expect(toBookableVariant(null)).toBeNull();
    const record = variant();
    expect(toBookableVariant(record)).toMatchObject({
      sizeName: null,
      colorName: null,
      depositPerItem: 300000,
      availableInventory: [],
    });
    record.depositAmountOverride = new Prisma.Decimal(0);
    expect(toBookableVariant(record)).toMatchObject({ depositPerItem: 0 });
  });

  it('uses strict overlap endpoints and loads only inventory required for availability', () => {
    const input = {
      shopId: 'shop',
      variantId: 'variant',
      from: now,
      until: new Date('2026-09-13T01:30:00Z'),
    };
    const where = availableInventoryWhere(input);
    expect(where.allocations.none).toEqual({
      OR: [
        {
          status: { in: ['HELD', 'CONFIRMED', 'ACTIVE'] },
          reservedFrom: { lt: input.until },
          reservedUntil: { gt: input.from },
        },
        { status: 'ACTIVE', releasedAt: null },
      ],
    });
    expect(where.currentStatus).toBe('AVAILABLE');
    expect(where).toMatchObject({ isActive: true, archivedAt: null });
    const include = bookableVariantInclude(input);
    expect(include.inventoryItems.where).toEqual(where);
    expect(include.product).toBe(true);
    expect(include).not.toHaveProperty('rentalRates');
    expect(include.inventoryItems.orderBy).toEqual([{ totalRentalCount: 'asc' }, { sku: 'asc' }]);
  });
});
// Delegate spies only: these tests never connect to a database and do not prove DB rollback.
describe('repository persistence boundaries', () => {
  let prisma: PrismaService;
  beforeEach(() => {
    prisma = new PrismaService();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('preserves shop-scoped missing product and rental reads', async () => {
    const product = jest.spyOn(prisma.product, 'findFirst').mockResolvedValue(null);
    const order = jest.spyOn(prisma.rentalOrder, 'findFirst').mockResolvedValue(null);
    expect(
      await new PrismaCatalogRepository(
        prisma,
        new ConfiguredPublicMediaUrlResolver('https://assets.test.example'),
        rentalPolicies,
      ).findProduct('shop', 'missing'),
    ).toBeNull();
    expect(
      await new PrismaRentalRepository(prisma, { now: () => new Date() }, rentalPolicies).get(
        'shop',
        'missing',
      ),
    ).toBeNull();
    expect(product.mock.calls[0]?.[0]?.where).toEqual({
      id: 'missing',
      shopId: 'shop',
    });
    expect(order.mock.calls[0]?.[0]?.where).toEqual({ id: 'missing', shopId: 'shop' });
    expect(order.mock.calls[0]?.[0]?.include).toMatchObject({
      charges: { where: { voidedAt: null } },
      payments: { where: { status: 'COMPLETED', voidedAt: null } },
    });
  });

  it('includes archived products in the admin list while excluding them from product lookup', async () => {
    const find = jest.spyOn(prisma.product, 'findMany').mockResolvedValue([]);
    jest.spyOn(prisma.product, 'count').mockResolvedValue(0);
    jest.spyOn(prisma, '$transaction').mockResolvedValue([[], 0]);
    const catalog = new PrismaCatalogRepository(
      prisma,
      new ConfiguredPublicMediaUrlResolver('https://assets.test.example'),
      rentalPolicies,
    );
    const query = { shopId: 'shop', page: 1, limit: 10 };

    await catalog.listProducts(query);
    await catalog.listProducts({ ...query, status: 'ARCHIVED' });
    await catalog.listProducts({ ...query, status: 'INACTIVE' });
    await catalog.lookupProducts(query);

    expect(find.mock.calls.map(([args]) => args?.where)).toEqual([
      { shopId: 'shop' },
      { shopId: 'shop', status: 'ARCHIVED' },
      { shopId: 'shop', status: 'INACTIVE', archivedAt: null },
      { shopId: 'shop', archivedAt: null },
    ]);
  });

  it('restores only archived products in the current shop with one conditional write', async () => {
    const update = jest.spyOn(prisma.product, 'updateMany').mockResolvedValue({ count: 1 });
    const catalog = new PrismaCatalogRepository(
      prisma,
      new ConfiguredPublicMediaUrlResolver('https://assets.test.example'),
      rentalPolicies,
    );

    await expect(catalog.restoreProduct('shop', 'product')).resolves.toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'product', shopId: 'shop', status: 'ARCHIVED', archivedAt: { not: null } },
      data: { status: 'INACTIVE', archivedAt: null },
    });
    update.mockResolvedValue({ count: 0 });
    await expect(catalog.restoreProduct('shop', 'product')).resolves.toBe(false);
  });

  it('preserves the catalog detail relation filters and ordering', async () => {
    const find = jest.spyOn(prisma.product, 'findFirst').mockResolvedValue(null);
    await new PrismaCatalogRepository(
      prisma,
      new ConfiguredPublicMediaUrlResolver('https://assets.test.example'),
      rentalPolicies,
    ).findProduct('shop', 'product');
    expect(find.mock.calls[0]?.[0]?.select).toMatchObject({
      category: { select: { id: true, code: true, name: true, isActive: true } },
      media: { orderBy: { sortOrder: 'asc' }, select: { storageKey: true, url: true } },
      variants: {
        select: {
          size: { select: { name: true } },
          color: { select: { name: true, hexColor: true } },
          _count: { select: { inventoryItems: { where: { isActive: true } } } },
        },
      },
    });
  });

  it('retains serializable isolation and translates exclusion errors for rescheduling', async () => {
    const transaction = jest
      .spyOn(prisma, '$transaction')
      .mockRejectedValue(new Error('rental_item_no_overlap'));
    await expect(
      new PrismaRentalRepository(prisma, { now: () => new Date() }, rentalPolicies).reschedule({
        shopId: 'shop',
        orderId: 'order',
        from: now,
        until: now,
        changedBy: 'user',
      }),
    ).rejects.toBeInstanceOf(RentalOverlapError);
    expect(transaction.mock.calls[0]?.[1]).toEqual({ isolationLevel: 'Serializable' });
  });

  it('propagates unrelated persistence errors unchanged', async () => {
    const failure = new Error('connection unavailable');
    jest.spyOn(prisma, '$transaction').mockRejectedValue(failure);
    await expect(
      new PrismaRentalRepository(prisma, { now: () => new Date() }, rentalPolicies).reschedule({
        shopId: 'shop',
        orderId: 'order',
        from: now,
        until: now,
        changedBy: 'user',
      }),
    ).rejects.toBe(failure);
  });

  it('rejects a duplicate normalized category code before creating it', async () => {
    const lookup = jest.spyOn(prisma.category, 'count').mockResolvedValue(1);
    const create = jest.spyOn(prisma.category, 'create');
    await expect(
      new PrismaCatalogRepository(
        prisma,
        new ConfiguredPublicMediaUrlResolver('https://assets.test.example'),
        rentalPolicies,
      ).createCategory('shop', {
        code: 'BB',
        name: 'Ba ba',
        status: 'ACTIVE',
        sortOrder: 0,
      }),
    ).rejects.toBeInstanceOf(CatalogInvariantError);
    expect(lookup.mock.calls[0]?.[0]?.where).toEqual({ shopId: 'shop', code: 'BB' });
    expect(create.mock.calls).toHaveLength(0);
  });

  it('uses the supplied transaction for catalog aggregate validation and propagates failure', async () => {
    const tx = new PrismaService();
    const root = jest.spyOn(prisma.category, 'count');
    const lookup = jest.spyOn(tx.category, 'findFirst').mockResolvedValue(null);
    jest.spyOn(prisma, '$transaction').mockImplementation((operation) => operation(tx));
    await expect(
      new PrismaCatalogRepository(
        prisma,
        new ConfiguredPublicMediaUrlResolver('https://assets.test.example'),
        rentalPolicies,
      ).createProduct('shop', {
        code: 'BB',
        name: 'Ba ba',
        categoryId: 'other',
        defaultDepositAmount: 300000,
        isPublic: true,
        variants: [],
        media: [],
      }),
    ).rejects.toBeInstanceOf(CatalogInvariantError);
    expect(root.mock.calls).toHaveLength(0);
    expect(lookup.mock.calls[0]?.[0]).toEqual({
      where: { id: 'other', shopId: 'shop' },
      select: { isActive: true },
    });
  });

  it('keeps rental creation inside the supplied transaction when a write fails', async () => {
    const tx = new PrismaService();
    const failure = new Error('write failed');
    const root = jest.spyOn(prisma.rentalOrder, 'create');
    const write = jest.spyOn(tx.rentalOrder, 'create').mockRejectedValue(failure);
    const outbox = jest.spyOn(tx.outboxEvent, 'create');
    const eligibleVariants = [
      { id: 'variant', productId: 'product', product: { allowFreeAccessory: false } },
    ] satisfies Array<{ id: string; productId: string; product: { allowFreeAccessory: boolean } }>;
    Object.defineProperty(tx.productVariant, 'findMany', {
      configurable: true,
      value: jest.fn().mockResolvedValue(eligibleVariants),
    });
    jest.spyOn(tx.inventoryItem, 'count').mockResolvedValue(1);
    jest.spyOn(prisma, '$transaction').mockImplementation((operation) => operation(tx));
    await expect(
      new PrismaRentalRepository(prisma, { now: () => new Date() }, rentalPolicies).createOrder({
        shopId: 'shop',
        customerId: 'customer',
        orderNumber: 'R-01',
        source: 'OFFLINE',
        rentalStartAt: now,
        rentalEndAt: new Date(now.getTime() + 86400000),
        createdBy: 'user',
        discountTotal: 0,
        lines: [
          {
            productId: 'product',
            variantId: 'variant',
            productName: 'Ba ba',
            variantName: 'BB-01',
            quantity: 1,
            unitRentalPrice: 50000,
            depositAmount: 0,
            lineTotal: 50000,
            pricingSnapshot: cyclePricingSnapshot({
              durationDays: 1,
              unitRentalPrice: 50000,
              depositPerItem: 0,
            }),
            inventory: [{ id: 'inventory', sku: 'BB-01-001' }],
          },
        ],
        charges: [],
      }),
    ).rejects.toBe(failure);
    expect(root.mock.calls).toHaveLength(0);
    expect(write.mock.calls[0]?.[0]?.data).toMatchObject({
      shopId: 'shop',
      status: 'RESERVED',
      paymentStatus: 'UNPAID',
      depositStatus: 'NOT_REQUIRED',
    });
    expect(outbox.mock.calls).toHaveLength(0);
  });
});
