import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@common/clock/clock';
import {
  assertOnlineRentalDuration,
  calculateRentalDurationDays,
  parseWebRentalDateRangeInput,
} from '@modules/rentals/public/web-rental-period';
import {
  RENTAL_POLICY_PROVIDER,
  type RentalPolicyProvider,
} from '@modules/settings/public/rental-policy';
import {
  STOREFRONT_CATALOG_REPOSITORY,
  type StorefrontCatalogRepository,
} from '../domain/storefront-catalog.repository';
import type {
  StorefrontCategory,
  StorefrontCatalogFilters,
  StorefrontProductDetails,
  StorefrontProductPage,
  StorefrontSelectionInput,
  StorefrontSelectionResolution,
  WebProductListFilterInput,
  WebCatalogFiltersInput,
} from './web-catalog.contracts';
import {
  CatalogResourceNotFoundError,
  InvalidCatalogInputError,
} from './catalog-application.errors';

@Injectable()
export class WebCatalogService {
  constructor(
    @Inject(STOREFRONT_CATALOG_REPOSITORY)
    private readonly repository: StorefrontCatalogRepository,
    @Inject(RENTAL_POLICY_PROVIDER) private readonly policies: RentalPolicyProvider,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async listCategories(shopId: string): Promise<StorefrontCategory[]> {
    return this.repository.listStorefrontCategories(shopId);
  }

  async listFilters(
    shopId: string,
    query: WebCatalogFiltersInput,
  ): Promise<StorefrontCatalogFilters> {
    return this.repository.listStorefrontFilters({
      shopId,
      category: query.category,
      allowFreeAccessory: query.allowFreeAccessory,
    });
  }

  async listProducts(
    shopId: string,
    query: WebProductListFilterInput,
  ): Promise<StorefrontProductPage> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const period = await this.readAvailabilityPeriod(shopId, query);

    return this.repository.listStorefrontProducts({
      shopId,
      page,
      limit,
      q: query.q,
      allowFreeAccessory: query.allowFreeAccessory,
      category: query.category,
      size: query.size,
      color: query.color,
      sort: query.sort,
      ...(period ? { period } : {}),
    });
  }

  private async readAvailabilityPeriod(
    shopId: string,
    { pickupDate, returnDate }: WebProductListFilterInput,
  ) {
    if (pickupDate === undefined && returnDate === undefined) return undefined;
    if (!pickupDate || !returnDate) {
      throw new InvalidCatalogInputError('Chọn đủ ngày giờ nhận và ngày giờ trả.');
    }
    const period = parseWebRentalDateRangeInput({ pickupDate, returnDate });
    const currentMinute = Math.floor(this.clock.now().getTime() / 60_000) * 60_000;
    if (period.from.getTime() < currentMinute) {
      throw new InvalidCatalogInputError('Thời điểm nhận không được trước hiện tại.');
    }
    const { rentalPricing } = await this.policies.getPolicy(shopId);
    assertOnlineRentalDuration(
      calculateRentalDurationDays(period.from, period.until),
      rentalPricing,
    );
    return period;
  }

  async listLatestProducts(shopId: string): Promise<StorefrontProductPage> {
    return this.repository.listStorefrontProducts({
      shopId,
      page: 1,
      limit: 8,
      sort: 'newest',
      allowFreeAccessory: false,
    });
  }

  async getProduct(shopId: string, slug: string): Promise<StorefrontProductDetails> {
    const product = await this.repository.findStorefrontProductBySlug(shopId, slug);
    if (!product) {
      throw new CatalogResourceNotFoundError('Không tìm thấy sản phẩm.');
    }

    return product;
  }

  async resolveSelections(
    shopId: string,
    selections: StorefrontSelectionInput[],
  ): Promise<StorefrontSelectionResolution[]> {
    return this.repository.resolveStorefrontSelections({ shopId, selections });
  }
}
