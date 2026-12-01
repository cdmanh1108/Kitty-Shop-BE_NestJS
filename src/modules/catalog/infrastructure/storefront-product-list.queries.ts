import type { PublicMediaUrlResolver } from '@common/storage/public-url.resolver';
import { paginateMeta } from '@common/types/pagination';
import type { PrismaService } from '@database/prisma/prisma.service';
import type { Prisma } from '@prisma/client';
import { availableInventoryWhere } from '@modules/rentals/public/rental-availability-query';
import type {
  StorefrontProductItem,
  StorefrontProductListCriteria,
  StorefrontProductPage,
} from '../domain/catalog.models';
import {
  toStorefrontProductItem,
  storefrontProductBaseWhere,
  storefrontProductSelect,
  storefrontVariantBaseWhere,
} from './storefront-product.projection';

export async function listStorefrontProducts(
  prisma: PrismaService,
  mediaUrls: PublicMediaUrlResolver,
  input: StorefrontProductListCriteria,
  defaultRentalPrice: number,
): Promise<StorefrontProductPage> {
  const page = Math.min(1000, Math.max(1, input.page));
  const limit = Math.min(100, Math.max(1, input.limit));
  const skip = (page - 1) * limit;

  // Build Prisma where clause enforcing shop tenancy and public visibility
  const where: Prisma.ProductWhereInput = {
    ...storefrontProductBaseWhere(input.shopId, input.category, input.allowFreeAccessory),
  };

  if (input.q?.trim()) {
    const search = input.q.trim();
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { code: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
    ];
  }

  const variantFilter: Prisma.ProductVariantWhereInput = {
    ...storefrontVariantBaseWhere(),
  };
  let hasVariantFilter = false;

  if (input.size?.trim()) {
    variantFilter.size = { name: { equals: input.size.trim(), mode: 'insensitive' } };
    hasVariantFilter = true;
  }

  if (input.color?.trim()) {
    variantFilter.color = { name: { equals: input.color.trim(), mode: 'insensitive' } };
    hasVariantFilter = true;
  }

  if (input.period) {
    variantFilter.inventoryItems = {
      some: { shopId: input.shopId, ...availableInventoryWhere(input.period) },
    };
  }
  if (hasVariantFilter || input.period) {
    where.variants = { some: variantFilter };
  }

  let orderBy: Prisma.ProductOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'desc' }];
  if (input.sort === 'name_asc') orderBy = [{ name: 'asc' }, { id: 'asc' }];
  else if (input.sort === 'name_desc') orderBy = [{ name: 'desc' }, { id: 'desc' }];

  const select = input.period
    ? {
        ...storefrontProductSelect,
        variants: {
          ...storefrontProductSelect.variants,
          where: variantFilter,
          orderBy: { id: 'asc' as const },
          take: 1,
        },
      }
    : storefrontProductSelect;
  const [products, total] = await prisma.$transaction(
    [
      prisma.product.findMany({ where, skip, take: limit, orderBy, select }),
      prisma.product.count({ where }),
    ],
    input.period ? { isolationLevel: 'RepeatableRead' } : undefined,
  );
  const items: StorefrontProductItem[] = products.map((product) => ({
    ...toStorefrontProductItem(product, mediaUrls, defaultRentalPrice),
    ...(input.period ? { matchingVariantId: product.variants[0]?.id } : {}),
  }));

  return {
    items,
    meta: paginateMeta(page, limit, total),
  };
}
