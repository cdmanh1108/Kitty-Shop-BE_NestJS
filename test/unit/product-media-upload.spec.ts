import type { ObjectStoragePort } from '@common/storage/object-storage.port';
import type { AuditPort } from '@modules/audit/domain/audit.port';
import type { CurrentUser } from '@common/types/current-user';
import type { CatalogProductRepository } from '@modules/catalog/domain/catalog-product.repository';
import type { ProductMediaRecord } from '@modules/catalog/domain/catalog.records';
import { ProductMediaService } from '@modules/catalog/application/product-media.service';
import {
  CatalogResourceNotFoundError,
  InvalidCatalogInputError,
} from '@modules/catalog/application/catalog-application.errors';
import { computeContentHash, buildProductMediaKey } from '@common/storage/storage-key.builder';
import { sharp } from '@common/storage/sharp';

describe('ProductMediaService', () => {
  const user: CurrentUser = {
    userId: 'user-1',
    memberId: 'member-1',
    shopId: 'shop-1',
    email: 'admin@kitty.vn',
    fullName: 'Admin',
    permissions: ['catalog.manage'],
  };
  const pixels = { width: 4, height: 2, channels: 3 as const, background: '#234567' };
  let image: Buffer;
  const mediaRecord: ProductMediaRecord = {
    id: 'media-1',
    shopId: user.shopId,
    productId: 'product-1',
    variantId: null,
    mediaType: 'IMAGE',
    storageKey: 'shops/shop-a/products/dress-1/hash.jpg',
    url: 'https://assets.example.test/shops/shop-a/products/dress-1/hash.jpg',
    altText: null,
    sortOrder: 0,
    isPrimary: false,
    metadata: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  };

  let repository: CatalogProductRepository;
  let storage: ObjectStoragePort;
  let auditLog: jest.MockedFunction<AuditPort['log']>;
  let cleanupLog: jest.MockedFunction<(message: unknown) => void>;
  let addMedia: jest.MockedFunction<CatalogProductRepository['addProductMedia']>;
  let claimUpload: jest.MockedFunction<CatalogProductRepository['claimProductMediaUpload']>;
  let releaseUpload: jest.MockedFunction<CatalogProductRepository['releaseProductMediaUpload']>;
  let findTarget: jest.MockedFunction<CatalogProductRepository['findProductMediaUploadTarget']>;
  let countByKey: jest.MockedFunction<CatalogProductRepository['countProductMediaByStorageKey']>;
  let removeMedia: jest.MockedFunction<CatalogProductRepository['removeProductMedia']>;
  let putObject: jest.MockedFunction<ObjectStoragePort['putObject']>;
  let deleteObject: jest.MockedFunction<ObjectStoragePort['deleteObject']>;
  let service: ProductMediaService;

  beforeAll(async () => {
    image = await sharp({ create: pixels }).jpeg().toBuffer();
  });

  beforeEach(() => {
    addMedia = jest.fn();
    claimUpload = jest.fn();
    releaseUpload = jest.fn();
    findTarget = jest.fn().mockResolvedValue({ shopCode: 'Shop A', productCode: 'Dress 1' });
    countByKey = jest.fn().mockResolvedValue(0);
    removeMedia = jest.fn();
    repository = {
      lookupProducts: jest.fn(),
      listProducts: jest.fn(),
      findProduct: jest.fn(),
      createProduct: jest.fn(),
      addVariant: jest.fn(),
      updateProductVariant: jest.fn(),
      setProductVariantArchived: jest.fn(),
      deleteProductVariant: jest.fn(),
      updateProduct: jest.fn(),
      archiveProduct: jest.fn(),
      restoreProduct: jest.fn(),
      addProductMedia: addMedia,
      claimProductMediaUpload: claimUpload,
      releaseProductMediaUpload: releaseUpload,
      setPrimaryProductMedia: jest.fn(),
      findProductMediaUploadTarget: findTarget,
      countProductMediaByStorageKey: countByKey,
      removeProductMedia: removeMedia,
    };
    putObject = jest
      .fn()
      .mockImplementation((input: Parameters<ObjectStoragePort['putObject']>[0]) =>
        Promise.resolve({
          storageKey: input.key,
          publicUrl: `https://assets.example.test/${input.key}`,
        }),
      );
    deleteObject = jest.fn().mockResolvedValue(undefined);
    storage = {
      getObject: jest.fn(),
      putObject,
      headObject: jest.fn(),
      deleteObject,
      getPublicUrl: jest.fn(),
    };
    auditLog = jest.fn().mockResolvedValue(undefined);
    cleanupLog = jest.fn();
    service = new ProductMediaService(
      repository,
      { log: auditLog },
      storage,
      { now: () => new Date('2026-01-01T00:00:00.000Z') },
      {
        create: () => ({ log: jest.fn(), error: cleanupLog }),
      },
    );
  });

  it('rejects a missing file, invalid image bytes, and a mismatched declared MIME type', async () => {
    await expect(service.uploadProductMedia(user, 'product-1', {})).rejects.toBeInstanceOf(
      InvalidCatalogInputError,
    );
    await expect(
      service.uploadProductMedia(user, 'product-1', {
        file: { buffer: Buffer.from('<html>'), mimetype: 'image/jpeg' },
      }),
    ).rejects.toBeInstanceOf(InvalidCatalogInputError);
    await expect(
      service.uploadProductMedia(user, 'product-1', {
        file: { buffer: image, mimetype: 'image/png' },
      }),
    ).rejects.toBeInstanceOf(InvalidCatalogInputError);

    expect(putObject).not.toHaveBeenCalled();
    expect(addMedia).not.toHaveBeenCalled();
  });

  it('checks shop scope before writing and stores validated media through the existing repository port', async () => {
    findTarget.mockResolvedValueOnce(null);
    await expect(
      service.uploadProductMedia(user, 'other-shop-product', {
        file: { buffer: image, mimetype: 'image/jpeg' },
      }),
    ).rejects.toBeInstanceOf(CatalogResourceNotFoundError);
    expect(putObject).not.toHaveBeenCalled();

    findTarget.mockResolvedValueOnce({ shopCode: 'Shop A', productCode: 'Dress 1' });
    const persistedMedia = {
      ...mediaRecord,
      altText: 'Front view',
    };
    addMedia.mockResolvedValueOnce(persistedMedia);
    const result = await service.uploadProductMedia(user, 'product-1', {
      file: { buffer: image, mimetype: 'image/jpeg' },
      altText: 'Front view',
    });
    const { key, body, contentType } = putObject.mock.calls[0]![0];
    const baseKey = buildProductMediaKey({
      shopCode: 'Shop A',
      productCode: 'Dress 1',
      contentHash: computeContentHash(Buffer.from(body)),
      extension: 'jpg',
    });
    expect(key.startsWith(baseKey.replace(/\.jpg$/, '-'))).toBe(true);
    expect(key.endsWith('.jpg')).toBe(true);
    expect(contentType).toBe('image/jpeg');
    expect(await sharp(body).metadata()).toMatchObject({ format: 'jpeg', width: 4, height: 2 });
    expect(addMedia).toHaveBeenCalledWith(
      user.shopId,
      'product-1',
      {
        url: `https://assets.example.test/${key}`,
        storageKey: key,
        altText: 'Front view',
        isPrimary: false,
        sortOrder: 0,
      },
      undefined,
    );
    expect(result).toBe(persistedMedia);
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CREATE', entityType: 'product_media' }),
    );
    expect(auditLog.mock.calls[0]?.[0].newValues).toEqual(
      expect.objectContaining({ storageKey: persistedMedia.storageKey }),
    );
  });

  it('rejects a truncated image, releasing the upload claim before any storage write', async () => {
    claimUpload.mockResolvedValueOnce({ state: 'CLAIMED', claimId: 'claim-1' });
    await expect(
      service.uploadProductMedia(user, 'product-1', {
        uploadIntentId: 'd0d40cbc-4d94-4892-96d8-e6f397811bb0',
        file: { buffer: image.subarray(0, 8), mimetype: 'image/jpeg' },
      }),
    ).rejects.toBeInstanceOf(InvalidCatalogInputError);
    expect(releaseUpload).toHaveBeenCalledWith(
      user.shopId,
      expect.objectContaining({ claimId: 'claim-1' }),
    );
    expect(putObject).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it.each(['gif', 'webp'] as const)(
    'preserves frames and timing for %s uploads',
    async (format) => {
      const first = await sharp({ create: pixels }).png().toBuffer();
      const second = await sharp({ create: { ...pixels, background: '#abcdef' } })
        .png()
        .toBuffer();
      const animation = { delay: [110, 220], loop: 2 };
      const animated = await sharp([first, second], { join: { animated: true } })
        .toFormat(format, animation)
        .toBuffer();
      addMedia.mockResolvedValueOnce(mediaRecord);
      await service.uploadProductMedia(user, 'product-1', {
        file: { buffer: animated, mimetype: `image/${format}` },
      });
      const { body } = putObject.mock.calls[0]![0];
      expect(await sharp(body).metadata()).toMatchObject({ format, pages: 2, ...animation });
    },
  );

  it('replays an acknowledged upload intent without writing another object', async () => {
    claimUpload.mockResolvedValueOnce({ state: 'COMPLETED', media: mediaRecord });
    await expect(
      service.uploadProductMedia(user, 'product-1', {
        uploadIntentId: 'd0d40cbc-4d94-4892-96d8-e6f397811bb0',
        file: { buffer: image, mimetype: 'image/jpeg' },
      }),
    ).resolves.toBe(mediaRecord);
    expect(putObject).not.toHaveBeenCalled();
    expect(addMedia).not.toHaveBeenCalled();
  });

  it('allocates a fresh object key even when the same image is uploaded again', async () => {
    addMedia.mockResolvedValue(mediaRecord);
    const command = { file: { buffer: image, mimetype: 'image/jpeg' } };
    await service.uploadProductMedia(user, 'product-1', command);
    await service.uploadProductMedia(user, 'product-1', command);
    const keys = putObject.mock.calls.map(([request]) => request.key);
    expect(new Set(keys).size).toBe(2);
  });

  it('cleans up an unreferenced object after persistence fails and preserves the persistence error', async () => {
    const persistenceError = new Error('database unavailable');
    addMedia.mockRejectedValueOnce(persistenceError);

    await expect(
      service.uploadProductMedia(user, 'product-1', {
        file: { buffer: image, mimetype: 'image/jpeg' },
      }),
    ).rejects.toBe(persistenceError);

    expect(countByKey).toHaveBeenCalledWith(
      expect.stringMatching(/^shops\/shop_a\/products\/dress_1\//),
    );
    expect(deleteObject).toHaveBeenCalledWith(expect.any(String), { purpose: 'cleanup' });
    expect(auditLog).not.toHaveBeenCalled();
  });

  it('does not replace a persistence error when best-effort upload cleanup also fails', async () => {
    const persistenceError = new Error('database unavailable');
    addMedia.mockRejectedValueOnce(persistenceError);
    deleteObject.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(
      service.uploadProductMedia(user, 'product-1', {
        file: { buffer: image, mimetype: 'image/jpeg' },
      }),
    ).rejects.toBe(persistenceError);

    expect(cleanupLog).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'catalog.product_media.storage_cleanup_failed',
        operation: 'upload',
      }),
    );
  });

  it('keeps shared managed media objects and never tries to delete external media URLs', async () => {
    countByKey.mockResolvedValueOnce(1);
    removeMedia.mockResolvedValueOnce({ storageKey: 'shared/key.jpg' });
    await service.removeProductMedia(user, 'product-1', 'media-shared');
    expect(countByKey).toHaveBeenCalledWith('shared/key.jpg');
    expect(deleteObject).not.toHaveBeenCalled();

    removeMedia.mockResolvedValueOnce({ storageKey: null });
    await service.removeProductMedia(user, 'product-1', 'media-external');
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it('keeps a successful DB deletion when object cleanup fails', async () => {
    removeMedia.mockResolvedValueOnce({ storageKey: 'unreferenced/key.jpg' });
    deleteObject.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(service.removeProductMedia(user, 'product-1', 'media-1')).resolves.toEqual({
      success: true,
    });
    expect(cleanupLog).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'catalog.product_media.storage_cleanup_failed',
        operation: 'delete',
        storageKey: 'unreferenced/key.jpg',
        errorClass: 'Error',
      }),
    );
  });
});
