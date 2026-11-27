import { ProductLookupPageResDto } from './dto/product-query.dto';
import { PERMISSIONS } from '@common/constants/permissions';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { Permissions } from '@common/decorators/permissions.decorator';
import { ApiSurface } from '@common/decorators/api-surface.decorator';
import type { CurrentUser as CurrentUserType } from '@common/types/current-user';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiConsumes,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiConflictResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ProductService } from '../../application/product.service';
import { ProductMediaService } from '../../application/product-media.service';
import {
  AddVariantReqDto,
  CreateProductReqDto,
  ProductMediaReqDto,
  ProductMediaResDto,
  ProductMediaUploadReqDto,
  ProductPageResDto,
  ProductResDto,
  ProductVariantResDto,
  UpdateProductReqDto,
  UpdateProductVariantReqDto,
  SetProductVariantArchivedReqDto,
} from './dto/product.dto';
import { ProductListQueryDto, ProductLookupQueryDto } from './dto/product-query.dto';
import {
  toAddVariantInput,
  toCreateProductInput,
  toProductListQuery,
  toProductMediaInput,
  toProductMediaUploadInput,
  toUpdateProductInput,
  toUpdateProductVariantInput,
} from '../catalog.mapper';
import { ProductMediaUploadInterceptor } from './product-media-upload.interceptor';

@ApiTags('Admin - Catalog')
@ApiSurface('admin')
@ApiBearerAuth('access-token')
@Controller('admin')
export class AdminProductController {
  constructor(
    private readonly service: ProductService,
    private readonly mediaService: ProductMediaService,
  ) {}

  @Get('products')
  @Permissions(PERMISSIONS.CATALOG_VIEW)
  @ApiOkResponse({ type: ProductPageResDto })
  listProducts(@CurrentUser() user: CurrentUserType, @Query() query: ProductListQueryDto) {
    return this.service.listProducts(user, toProductListQuery(query));
  }

  @Get('products/lookup')
  @Permissions(PERMISSIONS.CATALOG_VIEW)
  @ApiOkResponse({ type: ProductLookupPageResDto })
  lookupProducts(@CurrentUser() user: CurrentUserType, @Query() query: ProductLookupQueryDto) {
    return this.service.lookupProducts(user, {
      ...toProductListQuery(query),
      productId: query.productId,
    });
  }

  @Get('products/:id')
  @Permissions(PERMISSIONS.CATALOG_VIEW)
  @ApiOkResponse({ type: ProductResDto })
  getProduct(@CurrentUser() user: CurrentUserType, @Param('id') id: string) {
    return this.service.getProduct(user, id);
  }

  @Post('products')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({
    summary: 'Create product, variants, rates and initial physical inventory atomically',
  })
  @ApiCreatedResponse({ type: ProductResDto })
  createProduct(@CurrentUser() user: CurrentUserType, @Body() body: CreateProductReqDto) {
    return this.service.createProduct(user, toCreateProductInput(body));
  }

  @Post('products/:id/variants')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiCreatedResponse({ type: ProductVariantResDto })
  addVariant(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: AddVariantReqDto,
  ) {
    return this.service.addVariant(user, id, toAddVariantInput(body));
  }

  @Patch('products/:productId/variants/:variantId')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOkResponse({ type: ProductVariantResDto })
  @ApiNotFoundResponse({
    description: 'Không tìm thấy biến thể trong sản phẩm thuộc cửa hàng đã xác thực.',
  })
  @ApiConflictResponse({ description: 'Mã biến thể hoặc tổ hợp kích thước, màu sắc đã tồn tại.' })
  updateProductVariant(
    @CurrentUser() user: CurrentUserType,
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
    @Body() body: UpdateProductVariantReqDto,
  ) {
    return this.service.updateProductVariant(
      user,
      productId,
      variantId,
      toUpdateProductVariantInput(body),
    );
  }

  @Patch('products/:productId/variants/:variantId/status')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOkResponse({ type: ProductVariantResDto })
  @ApiNotFoundResponse({
    description: 'Không tìm thấy biến thể trong sản phẩm thuộc cửa hàng đã xác thực.',
  })
  @ApiConflictResponse({
    description: 'Không thể kích hoạt lại do dữ liệu tham chiếu không còn hợp lệ hoặc bị trùng.',
  })
  setProductVariantArchived(
    @CurrentUser() user: CurrentUserType,
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
    @Body() body: SetProductVariantArchivedReqDto,
  ) {
    return this.service.setProductVariantArchived(user, productId, variantId, body.archived);
  }

  @Delete('products/:productId/variants/:variantId')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOkResponse({ schema: { example: { success: true } } })
  @ApiNotFoundResponse({
    description: 'Không tìm thấy biến thể trong sản phẩm thuộc cửa hàng đã xác thực.',
  })
  @ApiConflictResponse({
    description: 'Biến thể đang được dữ liệu tồn kho hoặc lịch sử đơn thuê sử dụng.',
  })
  deleteProductVariant(
    @CurrentUser() user: CurrentUserType,
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
  ) {
    return this.service.deleteProductVariant(user, productId, variantId);
  }

  @Patch('products/:id')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOkResponse({ type: ProductResDto })
  updateProduct(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: UpdateProductReqDto,
  ) {
    return this.service.updateProduct(user, id, toUpdateProductInput(body));
  }

  @Delete('products/:id')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Safely archive a product if it has no active rental orders' })
  archiveProduct(@CurrentUser() user: CurrentUserType, @Param('id') id: string) {
    return this.service.archiveProduct(user, id);
  }

  @Patch('products/:id/restore')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Không tìm thấy sản phẩm đã lưu trữ.' })
  @ApiOperation({ summary: 'Restore an archived product as inactive' })
  restoreProduct(@CurrentUser() user: CurrentUserType, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.restoreProduct(user, id);
  }

  @Post('products/:id/media')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiCreatedResponse({ type: ProductMediaResDto })
  @ApiOperation({
    summary: 'Add an image to a product; setting primary clears the previous primary image',
  })
  addProductMedia(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Body() body: ProductMediaReqDto,
  ) {
    return this.mediaService.addProductMedia(user, id, toProductMediaInput(body));
  }

  @Post('products/:id/media/upload')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @UseInterceptors(ProductMediaUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload one managed product image; setting primary clears the previous primary image',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'JPEG, PNG, GIF or WEBP; max 15 MiB.',
        },
        altText: { type: 'string' },
        uploadIntentId: { type: 'string', format: 'uuid' },
        isPrimary: { type: 'boolean', default: false },
        sortOrder: { type: 'integer', default: 0 },
      },
    },
  })
  @ApiCreatedResponse({ type: ProductMediaResDto })
  @ApiBadRequestResponse({ description: 'Thiếu tệp hoặc dữ liệu ảnh/form không hợp lệ.' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy sản phẩm trong cửa hàng đã xác thực.' })
  @ApiConflictResponse({ description: 'Lượt tải đang xử lý, đã thay đổi hoặc ảnh đã bị gỡ.' })
  @ApiPayloadTooLargeResponse({ description: 'Ảnh sản phẩm vượt quá 15 MiB.' })
  uploadProductMedia(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined,
    @Body() body: ProductMediaUploadReqDto,
  ) {
    return this.mediaService.uploadProductMedia(
      user,
      id,
      toProductMediaUploadInput(body, file && { buffer: file.buffer, mimetype: file.mimetype }),
    );
  }

  @Delete('products/:id/media/:mediaId')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Remove a product image' })
  removeProductMedia(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Param('mediaId') mediaId: string,
  ) {
    return this.mediaService.removeProductMedia(user, id, mediaId);
  }

  @Patch('products/:id/media/:mediaId/primary')
  @Permissions(PERMISSIONS.CATALOG_MANAGE)
  @ApiOperation({ summary: 'Set an existing product image as the primary image' })
  @ApiOkResponse({ type: ProductMediaResDto })
  @ApiNotFoundResponse({ description: 'Không tìm thấy hình ảnh sản phẩm.' })
  setPrimaryProductMedia(
    @CurrentUser() user: CurrentUserType,
    @Param('id') id: string,
    @Param('mediaId') mediaId: string,
  ) {
    return this.mediaService.setPrimaryProductMedia(user, id, mediaId);
  }
}
