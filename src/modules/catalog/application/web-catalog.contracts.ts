import type {
  StorefrontCategory,
  StorefrontCatalogFilters,
  StorefrontProductDetails,
  StorefrontProductItem,
  StorefrontProductPage,
  StorefrontSelectionInput,
  StorefrontSelectionResolution,
} from '../domain/catalog.models';

export interface WebProductListFilterInput {
  pickupDate?: string;
  returnDate?: string;
  allowFreeAccessory?: boolean;
  page?: number;
  limit?: number;
  q?: string;
  category?: string;
  size?: string;
  color?: string;
  sort?: 'newest' | 'name_asc' | 'name_desc';
}

export interface WebCatalogFiltersInput {
  allowFreeAccessory?: boolean;
  category?: string;
}

export type {
  StorefrontCategory,
  StorefrontCatalogFilters,
  StorefrontProductDetails,
  StorefrontProductItem,
  StorefrontProductPage,
  StorefrontSelectionInput,
  StorefrontSelectionResolution,
};
