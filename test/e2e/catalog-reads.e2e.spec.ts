import { createTestProductWithVariant, createTestUserAndMember } from '../fixtures/test-factories';
import * as request from 'supertest';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../../src/database/prisma/prisma.service';
import {
  connectTestDatabase,
  resetTestDatabase,
  disconnectTestDatabase,
} from '../helpers/test-database';
import { createTestApp } from '../helpers/test-app';
import { generateTestAccessToken } from '../helpers/auth-helper';
import { rentalScenario } from '../fixtures/rental.fixture';
import { CLOCK } from '../../src/common/clock/clock';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/prisma-rental.repository';
import { cyclePricingSnapshot } from '../fixtures/rental-pricing.fixture';
import { rentalPolicies } from '../fixtures/rental-policy.fixture';

const clock = { now: () => new Date('2030-01-01T00:00:00Z') };

describe('Catalog read HTTP contracts', () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  beforeAll(async () => {
    prisma = await connectTestDatabase();
    app = await createTestApp((builder) => builder.overrideProvider(CLOCK).useValue(clock));
    server = app.getHttpServer() as Server;
  });
  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });
  afterAll(async () => {
    if (app) await app.close();
    await disconnectTestDatabase();
  });

  it('filters physical availability before pagination and returns a matching size and color', async () => {
    const f = await rentalScenario(prisma);
    const shopId = f.shop.id;
    const dateRange = {
      pickupDate: '2030-01-03T09:00:00+07:00',
      returnDate: '2030-01-04T09:00:00+07:00',
    };
    const endpoint = '/api/v1/web/products';
    const [sizeM, sizeL, white] = await Promise.all([
      prisma.size.create({ data: { shopId, code: 'M', name: 'M' } }),
      prisma.size.create({ data: { shopId, code: 'L', name: 'L' } }),
      prisma.color.create({ data: { shopId, code: 'WHITE', name: 'Trắng' } }),
    ]);
    await prisma.productVariant.update({
      where: { id: f.variant.id },
      data: { sizeId: sizeM.id, colorId: white.id },
    });
    const matching = await createTestProductWithVariant(prisma, shopId, { inventoryCount: 2 });
    await prisma.productVariant.update({
      where: { id: matching.variant.id },
      data: { sizeId: sizeM.id, colorId: white.id },
    });
    const otherVariant = await prisma.productVariant.create({
      data: {
        shopId,
        productId: f.product.id,
        variantCode: 'AVAILABLE-L',
        sizeId: sizeL.id,
        colorId: white.id,
        status: 'ACTIVE',
      },
    });
    await prisma.inventoryItem.create({
      data: {
        shopId,
        variantId: otherVariant.id,
        sku: 'AVAILABLE-L-1',
        currentStatus: 'AVAILABLE',
      },
    });
    const [item] = await prisma.inventoryItem.findMany({ where: { variantId: f.variant.id } });
    if (!item) throw new Error('Fixture requires an inventory item');
    await prisma.inventoryItem.updateMany({
      where: { variantId: f.variant.id, id: { not: item.id } },
      data: { currentStatus: 'CLEANING' },
    });
    const repo = new PrismaRentalRepository(prisma, clock, rentalPolicies);
    const held = await repo.createOrder({
      shopId,
      orderNumber: 'DATED-CATALOG-HOLD',
      customerId: f.customer.id,
      source: 'OFFLINE',
      rentalStartAt: new Date(dateRange.pickupDate),
      rentalEndAt: new Date(dateRange.returnDate),
      discountTotal: 0,
      lines: [
        {
          productId: f.product.id,
          variantId: f.variant.id,
          productName: f.product.name,
          variantName: f.variant.variantCode,
          quantity: 1,
          unitRentalPrice: 50_000,
          depositAmount: 0,
          lineTotal: 50_000,
          pricingSnapshot: cyclePricingSnapshot({
            durationDays: 1,
            unitRentalPrice: 50_000,
            depositPerItem: 0,
          }),
          inventory: [{ id: item.id, sku: item.sku }],
        },
      ],
      charges: [],
    });
    if (!held) throw new Error('Fixture requires a held rental');
    const filters = { size: 'M', color: 'Trắng', limit: 1 };
    const result = await request(server)
      .get(endpoint)
      .query({ ...dateRange, ...filters })
      .expect(200);
    expect(result.body).toMatchObject({
      items: [
        {
          id: matching.product.id,
          size: 'M',
          color: 'Trắng',
          matchingVariantId: matching.variant.id,
        },
      ],
      meta: { total: 1, totalPages: 1 },
    });
    const adjacent = { pickupDate: dateRange.returnDate, returnDate: '2030-01-05T09:00:00+07:00' };
    const open = await request(server)
      .get(endpoint)
      .query({ ...adjacent, ...filters })
      .expect(200);
    expect(open.body).toMatchObject({ meta: { total: 2, totalPages: 2 } });
    await prisma.rentalItemAllocation.updateMany({
      where: { orderId: held.id },
      data: { status: 'ACTIVE' },
    });
    const overdue = await request(server)
      .get(endpoint)
      .query({ ...adjacent, ...filters })
      .expect(200);
    expect(overdue.body).toMatchObject({
      items: [{ id: matching.product.id }],
      meta: { total: 1 },
    });

    const unfiltered = await request(server).get(endpoint).query(filters).expect(200);
    expect(unfiltered.body).toMatchObject({ meta: { total: 2 } });
    const unfilteredProducts = unfiltered.body as { items: object[] };
    expect(unfilteredProducts.items[0]).not.toHaveProperty('matchingVariantId');
    for (const invalid of [
      { pickupDate: dateRange.pickupDate },
      { ...dateRange, pickupDate: '2030-01-03' },
      { pickupDate: dateRange.returnDate, returnDate: dateRange.pickupDate },
      { ...dateRange, pickupDate: '2029-12-31T09:00:00+07:00' },
      { ...dateRange, returnDate: '2030-02-01T09:00:00+07:00' },
    ]) {
      await request(server).get(endpoint).query(invalid).expect(400);
    }
  });

  it('routes static reads before detail IDs, validates bounds and enforces read permissions', async () => {
    const fixture = await rentalScenario(prisma);
    const token = generateTestAccessToken(fixture.principal);
    for (const path of [
      '/admin/products/lookup',
      '/admin/inventory/summary',
      '/admin/inventory/history',
    ]) {
      await request(server)
        .get('/api/v1' + path)
        .set('Authorization', 'Bearer ' + token)
        .expect(200);
      await request(server)
        .get('/api/v1' + path)
        .expect(401);
    }
    for (const path of [
      '/admin/products/lookup?limit=51',
      '/admin/products/lookup?page=0',
      '/admin/inventory/history?limit=101',
      '/admin/inventory/history?productId=bad',
      '/admin/products?limit=101',
      '/admin/inventory?limit=101',
    ]) {
      await request(server)
        .get('/api/v1' + path)
        .set('Authorization', 'Bearer ' + token)
        .expect(400);
    }
    const restricted = await createTestUserAndMember(prisma, fixture.shop.id, { permissions: [] });
    const denied = generateTestAccessToken({
      shopId: fixture.shop.id,
      userId: restricted.user.id,
      memberId: restricted.member.id,
    });
    await request(server)
      .get('/api/v1/admin/inventory/summary')
      .set('Authorization', 'Bearer ' + denied)
      .expect(403);
    await request(server)
      .get('/api/v1/admin/products/lookup')
      .set('Authorization', 'Bearer ' + denied)
      .expect(403);
    await request(server)
      .get('/api/v1/admin/inventory/history?shopId=' + fixture.shop.id)
      .set('Authorization', 'Bearer ' + token)
      .expect(400);
  });
});
