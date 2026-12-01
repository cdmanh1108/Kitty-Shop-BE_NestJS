import { TRANSACTION_STATUS } from '@modules/finance/public/payment-status';
import { paginateMeta } from '@common/types/pagination';
import type { PrismaService } from '@database/prisma/prisma.service';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { RentalOrderReader } from '../domain/ports/rental-order-reader.port';

export async function list(
  prisma: PrismaService,
  input: Parameters<RentalOrderReader['list']>[0],
): ReturnType<RentalOrderReader['list']> {
  const phoneSearch = input.search?.replace(/\D/g, '');
  const sortField = input.sortBy === 'totalAmount' ? 'grandTotal' : input.sortBy;
  const where = {
    shopId: input.shopId,
    ...(input.customerId ? { customerId: input.customerId } : {}),
    ...(input.webAccountId ? { webAccountId: input.webAccountId } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.paymentStatus ? { paymentStatus: input.paymentStatus } : {}),
    ...(input.from || input.until
      ? {
          rentalStartAt: input.until ? { lt: input.until } : undefined,
          rentalEndAt: input.from ? { gt: input.from } : undefined,
        }
      : {}),
    ...(input.search
      ? {
          OR: [
            { orderNumber: { contains: input.search, mode: 'insensitive' as const } },
            { customer: { fullName: { contains: input.search, mode: 'insensitive' as const } } },
            ...(phoneSearch ? [{ customer: { normalizedPhone: { contains: phoneSearch } } }] : []),
          ],
        }
      : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.rentalOrder.findMany({
      where,
      select: {
        id: true,
        orderNumber: true,
        customerId: true,
        rentalStartAt: true,
        rentalEndAt: true,
        status: true,
        paymentStatus: true,
        depositStatus: true,
        grandTotal: true,
        customer: { select: { id: true, fullName: true, phone: true } },
      },
      orderBy: sortField
        ? [{ [sortField]: input.sortDirection ?? 'asc' }, { id: 'desc' }]
        : [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (input.page - 1) * input.limit,
      take: input.limit,
    }),
    prisma.rentalOrder.count({ where }),
  ]);
  return {
    items: await withOrderCounts(prisma, input.shopId, items),
    meta: paginateMeta(input.page, input.limit, total),
  };
}

export async function listCalendar(
  prisma: PrismaService,
  input: Parameters<RentalOrderReader['listCalendar']>[0],
): ReturnType<RentalOrderReader['listCalendar']> {
  const orders = await prisma.rentalOrder.findMany({
    where: {
      shopId: input.shopId,
      rentalStartAt: { lt: input.until },
      rentalEndAt: { gt: input.from },
    },
    select: {
      id: true,
      orderNumber: true,
      rentalStartAt: true,
      rentalEndAt: true,
      status: true,
      customer: { select: { fullName: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const counted = await withOrderCounts(prisma, input.shopId, orders);
  return counted.map(({ customer, ...order }) => ({ ...order, customerName: customer.fullName }));
}

async function withOrderCounts<Row extends { id: string }>(
  prisma: PrismaService,
  shopId: string,
  orders: Row[],
) {
  if (!orders.length) return [];
  const counts = await prisma.rentalOrderItem.groupBy({
    by: ['orderId'],
    where: { shopId, orderId: { in: orders.map(({ id }) => id) } },
    orderBy: { orderId: 'asc' },
    _sum: { quantity: true },
    _count: { _all: true },
  });
  const byOrder = new Map(counts.map((row) => [row.orderId, row]));
  return orders.map((order) => {
    const count = byOrder.get(order.id);
    return {
      ...order,
      itemCount: count?._sum.quantity ?? 0,
      productCount: count?._count._all ?? 0,
    };
  });
}

export function get(
  prisma: PrismaService,
  shopId: string,
  id: string,
): ReturnType<RentalOrderReader['get']> {
  return getWithTx(prisma, shopId, id);
}

export async function getStatus(
  prisma: PrismaService,
  shopId: string,
  id: string,
): ReturnType<RentalOrderReader['getStatus']> {
  const order = await prisma.rentalOrder.findFirst({
    where: { id, shopId },
    select: { status: true },
  });
  return order?.status ?? null;
}

export function getSchedule(
  prisma: PrismaService,
  shopId: string,
  id: string,
): ReturnType<RentalOrderReader['getSchedule']> {
  return prisma.rentalOrder.findFirst({
    where: { id, shopId },
    select: { status: true, rentalStartAt: true, rentalEndAt: true },
  });
}

export function getWithTx(
  tx: Prisma.TransactionClient | PrismaClient,
  shopId: string,
  id: string,
): ReturnType<RentalOrderReader['get']> {
  return tx.rentalOrder.findFirst({
    where: { id, shopId },
    include: {
      confirmation: true,
      returnRecord: { include: { inspections: true } },
      settlement: true,
      customer: true,
      location: true,
      items: {
        include: {
          allocations: { include: { inventoryItem: true } },
          variant: {
            include: {
              media: {
                where: { mediaType: 'IMAGE' },
                orderBy: { sortOrder: 'asc' },
                take: 1,
              },
            },
          },
          product: {
            include: {
              media: {
                where: { mediaType: 'IMAGE' },
                orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
                take: 1,
              },
            },
          },
        },
      },
      charges: { where: { voidedAt: null }, orderBy: { createdAt: 'asc' } },
      payments: {
        where: { status: TRANSACTION_STATUS.COMPLETED, voidedAt: null },
        orderBy: { paidAt: 'asc' },
      },
      deliveries: { orderBy: { createdAt: 'asc' } },
      statusHistory: { orderBy: { changedAt: 'asc' } },
    },
  });
}
