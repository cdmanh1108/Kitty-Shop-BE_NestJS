import { Inject, Injectable } from '@nestjs/common';
import type { CurrentUser } from '@common/types/current-user';
import { calculateRentalDurationDays } from '../domain/rental-policy';
import {
  RENTAL_ORDER_READER,
  type RentalOrderReader,
} from '../domain/ports/rental-order-reader.port';
import type { RentalListQuery } from './rental.contracts';
import { InvalidRentalPeriodError, RentalNotFoundError } from './rental.errors';

const MAX_CALENDAR_DAYS = 42;

@Injectable()
export class RentalReadService {
  constructor(@Inject(RENTAL_ORDER_READER) private readonly orderReader: RentalOrderReader) {}

  list(user: CurrentUser, query: RentalListQuery) {
    if (query.from && query.until) {
      calculateRentalDurationDays(new Date(query.from), new Date(query.until));
    }
    return this.orderReader.list({
      shopId: user.shopId,
      page: query.page,
      customerId: query.customerId,
      webAccountId: query.webAccountId,
      limit: query.limit,
      search: query.search,
      status: query.status,
      paymentStatus: query.paymentStatus,
      from: query.from ? new Date(query.from) : undefined,
      until: query.until ? new Date(query.until) : undefined,
      sortBy: query.sortBy,
      sortDirection: query.sortDirection,
    });
  }

  listCalendar(user: CurrentUser, fromIso: string, untilIso: string) {
    const from = new Date(fromIso);
    const until = new Date(untilIso);
    if (calculateRentalDurationDays(from, until) > MAX_CALENDAR_DAYS) {
      throw new InvalidRentalPeriodError(
        `Lịch thuê chỉ xem được tối đa ${MAX_CALENDAR_DAYS} ngày mỗi lần.`,
      );
    }
    return this.orderReader.listCalendar({ shopId: user.shopId, from, until });
  }

  async get(user: CurrentUser, id: string) {
    const order = await this.orderReader.get(user.shopId, id);
    if (!order) throw new RentalNotFoundError('Không tìm thấy đơn thuê.');
    return order;
  }
}
