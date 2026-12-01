import { Prisma } from '@prisma/client';
import type { AuditPort } from '@modules/audit/domain/audit.port';
import type { CurrentUser } from '@common/types/current-user';
import type {
  CreateProductResult,
  ProductDetails,
  ProductVariantDetails,
  ProductVariantMutationResult,
  UpdateProductResult,
} from '../../src/modules/catalog/domain/catalog.models';
import {
  CATALOG_ERROR_CODE,
  CatalogCategoryError,
  CatalogInvariantError,
  CatalogProductSlugAlreadyExistsError,
} from '../../src/modules/catalog/domain/catalog-errors';
import type { CatalogProductRepository } from '../../src/modules/catalog/domain/catalog-product.repository';
import type { ProductVariantRecord } from '../../src/modules/catalog/domain/catalog.records';
import { ProductService } from '../../src/modules/catalog/application/product.service';
import {
  CatalogResourceNotFoundError,
  DuplicateProductVariantCombinationError,
  InvalidCatalogInputError,
} from '../../src/modules/catalog/application/catalog-application.errors';

describe('ProductService', () => {
  let repository: CatalogProductRepository;
  let audit: AuditPort;
  let service: ProductService;

  let findProductMock: jest.MockedFunction<CatalogProductRepository['findProduct']>;
  let createProductMock: jest.MockedFunction<CatalogProductRepository['createProduct']>;
  let updateProductMock: jest.MockedFunction<CatalogProductRepository['updateProduct']>;
  let archiveProductMock: jest.MockedFunction<CatalogProductRepository['archiveProduct']>;
  let restoreProductMock: jest.MockedFunction<CatalogProductRepository['restoreProduct']>;
  let updateProductVariantMock: jest.MockedFunction<
    CatalogProductRepository['updateProductVariant']
  >;
  let setProductVariantArchivedMock: jest.MockedFunction<
    CatalogProductRepository['setProductVariantArchived']
  >;
  let deleteProductVariantMock: jest.MockedFunction<
    CatalogProductRepository['deleteProductVariant']
  >;
  let auditLogMock: jest.MockedFunction<AuditPort['log']>;
  let invalidateCache: jest.Mock;

  const mockUser: CurrentUser = {
    userId: '11111111-1111-1111-1111-111111111111',
    memberId: '22222222-2222-2222-2222-222222222222',
    shopId: '33333333-3333-3333-3333-333333333333',
    email: 'admin@kitty.vn',
    fullName: 'Admin',
    permissions: ['catalog.view', 'catalog.manage'],
  };

  beforeEach(() => {
    findProductMock = jest.fn();
    createProductMock = jest.fn();
    updateProductMock = jest.fn();
    archiveProductMock = jest.fn();
    restoreProductMock = jest.fn();
    updateProductVariantMock = jest.fn();
    setProductVariantArchivedMock = jest.fn();
    deleteProductVariantMock = jest.fn();
    auditLogMock = jest.fn().mockResolvedValue(undefined);

    repository = {
      lookupProducts: jest.fn(),
      listProducts: jest.fn(),
      findProduct: findProductMock,
      createProduct: createProductMock,
      addVariant: jest.fn(),
      updateProductVariant: updateProductVariantMock,
      setProductVariantArchived: setProductVariantArchivedMock,
      deleteProductVariant: deleteProductVariantMock,
      updateProduct: updateProductMock,
      archiveProduct: archiveProductMock,
      restoreProduct: restoreProductMock,
      addProductMedia: jest.fn(),
      claimProductMediaUpload: jest.fn(),
      releaseProductMediaUpload: jest.fn(),
      setPrimaryProductMedia: jest.fn(),
      findProductMediaUploadTarget: jest.fn(),
      countProductMediaByStorageKey: jest.fn(),
      removeProductMedia: jest.fn(),
    };
    audit = {
      log: auditLogMock,
    };
    invalidateCache = jest.fn().mockResolvedValue(undefined);
    service = new ProductService(repository, audit, { invalidate: invalidateCache });
  });

  describe('getProduct', () => {
    it('returns the product from one shop-scoped read', async () => {
      const product: NonNullable<ProductDetails> = {
        id: 'prod-1',
        code: 'DRESS-01',
        name: 'Váy Công Chúa',
        categoryId: 'cat-1',
        description: null,
        rentalPriceOverride: null,
        defaultDepositAmount: new Prisma.Decimal(0),
        replacementValue: null,
        facebookPostUrl: null,
        status: 'ACTIVE',
        isRentable: true,
        isPublic: true,
        allowFreeAccessory: false,
        freeAccessoryLimit: 1,
        createdAt: new Date('2026-11-28T00:00:00Z'),
        updatedAt: new Date('2026-11-28T00:00:00Z'),
        category: { id: 'cat-1', code: 'VAY', name: 'Váy', status: 'ACTIVE' },
        media: [],
        variants: [],
      };
      findProductMock.mockResolvedValue(product);

      await expect(service.getProduct(mockUser, product.id)).resolves.toBe(product);
      expect(findProductMock).toHaveBeenCalledTimes(1);
      expect(findProductMock).toHaveBeenCalledWith(mockUser.shopId, product.id);
    });

    it('reports a missing product within the current shop', async () => {
      findProductMock.mockResolvedValue(null);

      await expect(service.getProduct(mockUser, 'missing')).rejects.toBeInstanceOf(
        CatalogResourceNotFoundError,
      );
      expect(findProductMock).toHaveBeenCalledTimes(1);
      expect(findProductMock).toHaveBeenCalledWith(mockUser.shopId, 'missing');
    });
  });

  describe('createProduct', () => {
    it.each([
      ['CATEGORY_NOT_FOUND', CatalogInvariantError],
      ['CATEGORY_INACTIVE', CatalogInvariantError],
    ] as const)('maps %s to a semantic HTTP error', async (code, exceptionType) => {
      createProductMock.mockRejectedValue(new CatalogCategoryError(code));
      const promise = service.createProduct(mockUser, {
        code: 'DRESS-ERR',
        name: 'Dress',
        categoryId: 'category',
        defaultDepositAmount: 0,
        isPublic: true,
        variants: [],
        media: [],
      });
      await expect(promise).rejects.toBeInstanceOf(exceptionType);
      await expect(promise).rejects.toMatchObject({ code });
      expect(invalidateCache).not.toHaveBeenCalled();
    });

    it('creates product with multiple variants (M/Trắng and M/Hồng) atomically', async () => {
      const createdProduct: CreateProductResult = {
        freeAccessoryLimit: 1,
        allowFreeAccessory: false,
        id: 'prod-1',
        shopId: mockUser.shopId,
        categoryId: 'cat-1',
        code: 'DRESS-01',
        name: 'Váy Công Chúa',
        slug: 'vay-cong-chua',
        description: 'Mô tả',
        rentalPriceOverride: new Prisma.Decimal(80000),
        defaultDepositAmount: new Prisma.Decimal(200000),
        replacementValue: new Prisma.Decimal(1500000),
        facebookPostUrl: 'https://www.facebook.com/share/p/123456/',
        currency: 'VND',
        status: 'ACTIVE',
        isRentable: true,
        isPublic: true,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        archivedAt: null,
        variants: [],
        media: [],
      };
      let committed = false;
      createProductMock.mockImplementation(async () => {
        await Promise.resolve();
        committed = true;
        return createdProduct;
      });
      invalidateCache.mockImplementation(async () => {
        expect(committed).toBe(true);
        await Promise.resolve();
      });

      const result = await service.createProduct(mockUser, {
        code: 'DRESS-01',
        name: 'Váy Công Chúa',
        categoryId: 'cat-1',
        rentalPriceOverride: 80000,
        defaultDepositAmount: 200000,
        replacementValue: 1500000,
        facebookPostUrl: 'https://www.facebook.com/share/p/123456/',
        isPublic: true,
        variants: [
          {
            variantCode: 'DRESS-01-M-WHITE',
            sizeId: 'size-m',
            colorId: 'color-white',
            inventoryCount: 2,
          },
          {
            variantCode: 'DRESS-01-M-PINK',
            sizeId: 'size-m',
            colorId: 'color-pink',
            inventoryCount: 1,
          },
        ],
        media: [{ url: 'https://example.com/img.jpg', isPrimary: true, sortOrder: 0 }],
      });

      expect(result).toBe(createdProduct);
      expect(invalidateCache).toHaveBeenCalledTimes(1);
      expect(invalidateCache).toHaveBeenCalledWith('products');
      expect(createProductMock).toHaveBeenCalledWith(
        mockUser.shopId,
        expect.objectContaining({
          code: 'DRESS-01',
          name: 'Váy Công Chúa',
          rentalPriceOverride: 80000,
          replacementValue: 1500000,
          facebookPostUrl: 'https://www.facebook.com/share/p/123456/',
        }),
      );
      expect(auditLogMock).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CREATE', entityType: 'product' }),
      );
    });

    it('rejects duplicate variant combinations (same size and color)', async () => {
      await expect(
        service.createProduct(mockUser, {
          code: 'DRESS-02',
          name: 'Váy Xòe',
          categoryId: 'cat-1',
          defaultDepositAmount: 0,
          isPublic: true,
          variants: [
            {
              variantCode: 'DRESS-02-M-WHITE-1',
              sizeId: 'size-m',
              colorId: 'color-white',
              inventoryCount: 1,
            },
            {
              variantCode: 'DRESS-02-M-WHITE-2',
              sizeId: 'size-m',
              colorId: 'color-white',
              inventoryCount: 1,
            },
          ],
          media: [],
        }),
      ).rejects.toThrow(DuplicateProductVariantCombinationError);
    });

    it('rejects duplicate variant codes in request', async () => {
      await expect(
        service.createProduct(mockUser, {
          code: 'DRESS-03',
          name: 'Váy Hoa',
          categoryId: 'cat-1',
          defaultDepositAmount: 0,
          isPublic: true,
          variants: [
            {
              variantCode: 'DUP-CODE',
              sizeId: 'size-s',
              inventoryCount: 1,
            },
            {
              variantCode: 'DUP-CODE',
              sizeId: 'size-m',
              inventoryCount: 1,
            },
          ],
          media: [],
        }),
      ).rejects.toThrow(InvalidCatalogInputError);
    });

    it('rejects multiple primary images', async () => {
      await expect(
        service.createProduct(mockUser, {
          code: 'DRESS-04',
          name: 'Váy Ren',
          categoryId: 'cat-1',
          defaultDepositAmount: 0,
          isPublic: true,
          variants: [
            {
              variantCode: 'DRESS-04-S',
              inventoryCount: 1,
            },
          ],
          media: [
            { url: 'https://example.com/1.jpg', isPrimary: true, sortOrder: 0 },
            { url: 'https://example.com/2.jpg', isPrimary: true, sortOrder: 1 },
          ],
        }),
      ).rejects.toThrow(InvalidCatalogInputError);
    });

    it('throws Error with code PRODUCT_SLUG_ALREADY_EXISTS when slug already exists', async () => {
      createProductMock.mockRejectedValue(new CatalogProductSlugAlreadyExistsError());

      try {
        await service.createProduct(mockUser, {
          code: 'PROD-COLLIDE',
          name: 'Váy đỏ',
          slug: 'ao-dai-do',
          categoryId: 'cat-1',
          defaultDepositAmount: 0,
          isPublic: true,
          variants: [
            {
              variantCode: 'PROD-COLLIDE-S',
              inventoryCount: 1,
            },
          ],
          media: [],
        });
        fail('expected to throw Error');
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect(error).toMatchObject({
          code: 'PRODUCT_SLUG_ALREADY_EXISTS',
          message: 'Slug sản phẩm đã tồn tại trong cửa hàng.',
        });
      }
    });
  });

  describe('updateProduct', () => {
    it.each([undefined, null, 0, 80000])(
      'forwards product price %s while updating core fields',
      async (rentalPriceOverride) => {
        const updated: UpdateProductResult = {
          freeAccessoryLimit: 1,
          allowFreeAccessory: false,
          id: 'prod-1',
          shopId: mockUser.shopId,
          categoryId: 'cat-1',
          code: 'LEGACY-30K',
          name: 'Tên mới',
          slug: null,
          description: null,
          rentalPriceOverride: null,
          defaultDepositAmount: new Prisma.Decimal(0),
          replacementValue: new Prisma.Decimal(500000),
          facebookPostUrl: 'https://facebook.com/new-post',
          currency: 'VND',
          status: 'ACTIVE',
          isRentable: true,
          isPublic: true,
          metadata: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          archivedAt: null,
        };
        updateProductMock.mockResolvedValue(updated);

        const result = await service.updateProduct(mockUser, 'prod-1', {
          name: 'Tên mới',
          rentalPriceOverride,
          replacementValue: 500000,
          facebookPostUrl: 'https://facebook.com/new-post',
        });

        expect(result).toBe(updated);
        expect(updateProductMock).toHaveBeenCalledWith(
          mockUser.shopId,
          'prod-1',
          expect.objectContaining({
            name: 'Tên mới',
            rentalPriceOverride,
            replacementValue: 500000,
            facebookPostUrl: 'https://facebook.com/new-post',
          }),
        );
      },
    );

    it('throws Error when product does not exist', async () => {
      updateProductMock.mockResolvedValue(null);
      await expect(
        service.updateProduct(mockUser, 'non-existent', { name: 'Test' }),
      ).rejects.toThrow(CatalogResourceNotFoundError);
    });

    it('throws Error with code PRODUCT_SLUG_ALREADY_EXISTS when updated slug collides', async () => {
      updateProductMock.mockRejectedValue(new CatalogProductSlugAlreadyExistsError());

      try {
        await service.updateProduct(mockUser, 'prod-1', { slug: 'already-used-slug' });
        fail('expected to throw Error');
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect(error).toMatchObject({
          code: 'PRODUCT_SLUG_ALREADY_EXISTS',
          message: 'Slug sản phẩm đã tồn tại trong cửa hàng.',
        });
      }
    });

    it('forwards explicit slug when provided in updateProduct', async () => {
      const updated: UpdateProductResult = {
        freeAccessoryLimit: 1,
        allowFreeAccessory: false,
        id: 'prod-1',
        shopId: mockUser.shopId,
        categoryId: 'cat-1',
        code: 'PROD-1',
        name: 'Váy dạ hội',
        slug: 'vay-da-hoi-moi',
        description: null,
        rentalPriceOverride: null,
        defaultDepositAmount: new Prisma.Decimal(0),
        replacementValue: null,
        facebookPostUrl: null,
        currency: 'VND',
        status: 'ACTIVE',
        isRentable: true,
        isPublic: true,
        metadata: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        archivedAt: null,
      };
      updateProductMock.mockResolvedValue(updated);

      await service.updateProduct(mockUser, 'prod-1', {
        name: 'Váy dạ hội mới',
        slug: 'vay-da-hoi-moi',
      });

      expect(updateProductMock).toHaveBeenCalledWith(
        mockUser.shopId,
        'prod-1',
        expect.objectContaining({
          name: 'Váy dạ hội mới',
          slug: 'vay-da-hoi-moi',
        }),
      );
    });
  });

  describe('archiveProduct', () => {
    it('archives product when no active rentals exist', async () => {
      archiveProductMock.mockResolvedValue(true);
      const result = await service.archiveProduct(mockUser, 'prod-1');
      expect(result).toEqual({ success: true });
      expect(auditLogMock).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ARCHIVE', entityId: 'prod-1' }),
      );
    });

    it('throws Error when product has active rentals', async () => {
      archiveProductMock.mockRejectedValue(
        new CatalogInvariantError(
          CATALOG_ERROR_CODE.PRODUCT_ACTIVE_RENTAL,
          'Không thể lưu trữ sản phẩm đang có lịch thuê chưa kết thúc.',
        ),
      );
      await expect(service.archiveProduct(mockUser, 'prod-1')).rejects.toThrow(
        CatalogInvariantError,
      );
    });
  });

  describe('restoreProduct', () => {
    it('restores a product within the current shop and audits it as inactive', async () => {
      restoreProductMock.mockResolvedValue(true);
      await service.restoreProduct(mockUser, 'prod-1');
      expect(restoreProductMock).toHaveBeenCalledWith(mockUser.shopId, 'prod-1');
      expect(auditLogMock).toHaveBeenCalledWith({
        shopId: mockUser.shopId,
        actorUserId: mockUser.userId,
        actorMemberId: mockUser.memberId,
        action: 'RESTORE',
        entityType: 'product',
        entityId: 'prod-1',
        oldValues: { status: 'ARCHIVED' },
        newValues: { status: 'INACTIVE' },
      });
      expect(invalidateCache).toHaveBeenCalledWith('products');
    });

    it('reports a missing or non-archived product without audit or cache invalidation', async () => {
      restoreProductMock.mockResolvedValue(false);
      await expect(service.restoreProduct(mockUser, 'prod-1')).rejects.toBeInstanceOf(
        CatalogResourceNotFoundError,
      );
      expect(auditLogMock).not.toHaveBeenCalled();
      expect(invalidateCache).not.toHaveBeenCalled();
    });
  });

  describe('ProductVariant lifecycle', () => {
    const originalVariant: ProductVariantRecord = {
      id: 'variant-1',
      shopId: mockUser.shopId,
      productId: 'prod-1',
      variantCode: 'DRESS-S-RED',
      sizeId: 'size-s',
      colorId: 'color-red',
      depositAmountOverride: new Prisma.Decimal(100000),
      status: 'ACTIVE',
      metadata: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      archivedAt: null,
    };

    const variantDetails = (variant: ProductVariantRecord): ProductVariantDetails => ({
      id: variant.id,
      variantCode: variant.variantCode,
      sizeId: variant.sizeId,
      colorId: variant.colorId,
      depositAmountOverride: variant.depositAmountOverride,
      status: variant.status,
      archivedAt: variant.archivedAt,
      size: null,
      color: null,
      _count: { inventoryItems: 0 },
    });

    it('keeps omitted fields unchanged and allows explicit nulls in a partial update', async () => {
      const saved: ProductVariantRecord = {
        ...originalVariant,
        variantCode: 'DRESS-S-BLUE',
        colorId: null,
        depositAmountOverride: null,
      };
      const mutation: ProductVariantMutationResult = {
        before: originalVariant,
        variant: saved,
        details: variantDetails(saved),
        changed: true,
      };
      updateProductVariantMock.mockResolvedValue(mutation);

      const result = await service.updateProductVariant(mockUser, 'prod-1', 'variant-1', {
        variantCode: ' DRESS-S-BLUE ',
        colorId: null,
        depositAmountOverride: null,
      });

      expect(updateProductVariantMock).toHaveBeenCalledWith(
        mockUser.shopId,
        'prod-1',
        'variant-1',
        {
          variantCode: 'DRESS-S-BLUE',
          colorId: null,
          depositAmountOverride: null,
        },
      );
      expect(result).toMatchObject({
        variantCode: 'DRESS-S-BLUE',
        sizeId: 'size-s',
        colorId: null,
        depositAmountOverride: null,
        archivedAt: null,
      });
      const auditEntry = auditLogMock.mock.calls[0]?.[0];
      expect(auditEntry).toMatchObject({ action: 'UPDATE', entityType: 'product_variant' });
      expect(auditEntry?.oldValues).toMatchObject({ sizeId: 'size-s', colorId: 'color-red' });
      expect(auditEntry?.newValues).toMatchObject({ sizeId: 'size-s', colorId: null });
    });

    it('does not emit a second audit event for an idempotent archive request', async () => {
      setProductVariantArchivedMock.mockResolvedValue({
        before: originalVariant,
        variant: originalVariant,
        details: variantDetails(originalVariant),
        changed: false,
      });

      await service.setProductVariantArchived(mockUser, 'prod-1', 'variant-1', false);

      expect(setProductVariantArchivedMock).toHaveBeenCalledWith(
        mockUser.shopId,
        'prod-1',
        'variant-1',
        false,
      );
      expect(auditLogMock).not.toHaveBeenCalled();
    });

    it('audits successful archive and reactivation transitions', async () => {
      const archivedVariant = {
        ...originalVariant,
        archivedAt: new Date('2026-03-01T00:00:00.000Z'),
      };
      setProductVariantArchivedMock
        .mockResolvedValueOnce({
          before: originalVariant,
          variant: archivedVariant,
          details: variantDetails(archivedVariant),
          changed: true,
        })
        .mockResolvedValueOnce({
          before: archivedVariant,
          variant: originalVariant,
          details: variantDetails(originalVariant),
          changed: true,
        });

      await service.setProductVariantArchived(mockUser, 'prod-1', 'variant-1', true);
      expect(auditLogMock.mock.calls[0]?.[0]).toMatchObject({
        action: 'ARCHIVE',
        entityType: 'product_variant',
        oldValues: { archivedAt: null },
        newValues: { archivedAt: archivedVariant.archivedAt.toISOString() },
      });

      await service.setProductVariantArchived(mockUser, 'prod-1', 'variant-1', false);
      expect(auditLogMock.mock.calls[1]?.[0]).toMatchObject({
        action: 'REACTIVATE',
        entityType: 'product_variant',
        oldValues: { archivedAt: archivedVariant.archivedAt.toISOString() },
        newValues: { archivedAt: null },
      });
    });

    it('audits a successful hard delete with the last variant snapshot', async () => {
      deleteProductVariantMock.mockResolvedValue({ kind: 'DELETED', variant: originalVariant });

      await expect(service.deleteProductVariant(mockUser, 'prod-1', 'variant-1')).resolves.toEqual({
        success: true,
      });
      expect(auditLogMock.mock.calls[0]?.[0]).toMatchObject({
        action: 'DELETE',
        entityType: 'product_variant',
        oldValues: {
          id: 'variant-1',
          variantId: 'variant-1',
          productId: 'prod-1',
          variantCode: 'DRESS-S-RED',
          sizeId: 'size-s',
          colorId: 'color-red',
          archivedAt: null,
        },
        newValues: { productId: 'prod-1', deleted: true },
      });
    });

    it('reports a used variant without emitting a delete audit', async () => {
      deleteProductVariantMock.mockResolvedValue({ kind: 'IN_USE', variant: originalVariant });

      await expect(
        service.deleteProductVariant(mockUser, 'prod-1', 'variant-1'),
      ).rejects.toMatchObject({
        code: CATALOG_ERROR_CODE.PRODUCT_VARIANT_IN_USE,
        kind: 'CONFLICT',
      });
      expect(auditLogMock).not.toHaveBeenCalled();
    });
  });
});
