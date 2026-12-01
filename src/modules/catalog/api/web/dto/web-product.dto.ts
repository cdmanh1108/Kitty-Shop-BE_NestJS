import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class WebCategoryDto {
  @ApiProperty({ example: 'b6e82c18-9717-484d-a915-c26663f721d6' })
  id!: string;

  @ApiProperty({ example: 'VAY' })
  code!: string;

  @ApiProperty({ example: 'Váy thiết kế' })
  name!: string;

  @ApiProperty({ type: String, example: 'vay-thiet-ke', nullable: true })
  slug!: string | null;

  @ApiProperty({
    type: String,
    example: 'b6e82c18-9717-484d-a915-c26663f721d6',
    nullable: true,
  })
  parentId!: string | null;

  @ApiProperty({ example: 0 })
  sortOrder!: number;

  @ApiPropertyOptional({ example: 'Bộ sưu tập váy tiệc và sự kiện' })
  description?: string;
}

export class WebProductVariantSummaryDto {
  @ApiProperty({ example: 'c7f93d29-0828-4b21-b1e4-d2e82e44f3b1' })
  id!: string;

  @ApiProperty({ example: 'VAR-S-WHITE' })
  code!: string;

  @ApiPropertyOptional({ example: 'S' })
  size?: string;

  @ApiPropertyOptional({ example: 'Trắng' })
  color?: string;

  @ApiPropertyOptional({ example: 500000 })
  depositAmount?: number;
}

export class WebProductListItemDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Phân loại còn đồ phù hợp với bộ lọc ngày giờ, size và màu.',
  })
  matchingVariantId?: string;

  @ApiProperty({ type: Number, minimum: 0, default: 1 }) freeAccessoryLimit!: number;
  @ApiProperty({ type: Number, nullable: true }) rentalPriceOverride!: number | null;
  @ApiProperty({ type: Number, minimum: 0 }) rentalPrice!: number;
  @ApiPropertyOptional({ type: Boolean })
  allowFreeAccessory?: boolean;
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'SP-001' })
  code!: string;

  @ApiProperty({ example: 'dam-da-hoi-trang' })
  slug!: string;

  @ApiProperty({ example: 'Đầm dạ hội trắng lụa cao cấp' })
  name!: string;

  @ApiProperty({ example: 'b6e82c18-9717-484d-a915-c26663f721d6' })
  categoryId!: string;

  @ApiProperty({ example: 'Váy thiết kế' })
  categoryName!: string;

  @ApiProperty({ example: 'https://images.unsplash.com/photo-1' })
  imageUrl!: string;

  @ApiProperty({ example: 'S' })
  size!: string;

  @ApiProperty({ example: 'Trắng' })
  color!: string;

  @ApiProperty({ example: 500000, description: 'Tiền cọc dự kiến (VND)' })
  depositAmount!: number;

  @ApiProperty({ example: true })
  isRentable!: boolean;
}

export class WebProductDetailDto {
  @ApiProperty({ type: Number, nullable: true }) rentalPriceOverride!: number | null;
  @ApiProperty({ type: Number, minimum: 0 }) rentalPrice!: number;
  @ApiProperty({ type: Boolean }) allowFreeAccessory!: boolean;
  @ApiProperty({ type: Number, minimum: 0, default: 1 }) freeAccessoryLimit!: number;
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  id!: string;

  @ApiProperty({ example: 'SP-001' })
  code!: string;

  @ApiProperty({ example: 'dam-da-hoi-trang' })
  slug!: string;

  @ApiProperty({ example: 'Đầm dạ hội trắng lụa cao cấp' })
  name!: string;

  @ApiProperty({ example: 'b6e82c18-9717-484d-a915-c26663f721d6' })
  categoryId!: string;

  @ApiProperty({ example: 'Váy thiết kế' })
  categoryName!: string;

  @ApiProperty({ example: 'https://images.unsplash.com/photo-1' })
  imageUrl!: string;

  @ApiProperty({ type: [String], example: ['https://images.unsplash.com/photo-1'] })
  gallery!: string[];

  @ApiProperty({ example: 'S' })
  size!: string;

  @ApiProperty({ example: 'Trắng' })
  color!: string;

  @ApiProperty({ example: 500000, description: 'Tiền cọc dự kiến (VND)' })
  depositAmount!: number;

  @ApiProperty({ example: true })
  isRentable!: boolean;

  @ApiPropertyOptional({ example: 'Chất liệu lụa satin cao cấp, phù hợp tiệc tối.' })
  description?: string;

  @ApiPropertyOptional({ example: 'https://facebook.com/kitty/posts/123' })
  facebookPostUrl?: string;

  @ApiProperty({ type: [WebProductVariantSummaryDto] })
  variants!: WebProductVariantSummaryDto[];
}

export class WebPaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 45 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;
}

export class WebProductListResDto {
  @ApiProperty({ type: [WebProductListItemDto] })
  items!: WebProductListItemDto[];

  @ApiProperty({ type: WebPaginationMetaDto })
  meta!: WebPaginationMetaDto;
}

export class WebProductListQueryDto {
  @ApiPropertyOptional({ format: 'date-time', example: '2026-12-12T09:00:00+07:00' })
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsDateString({ strict: true }, { message: 'Ngày giờ nhận chưa hợp lệ.' })
  @MaxLength(40)
  pickupDate?: string;

  @ApiPropertyOptional({ format: 'date-time', example: '2026-12-13T09:00:00+07:00' })
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsDateString({ strict: true }, { message: 'Ngày giờ trả chưa hợp lệ.' })
  @MaxLength(40)
  returnDate?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Cho phép chọn thuê kèm miễn phí trong hạn mức của đơn.',
  })
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Tùy chọn thuê kèm miễn phí chưa hợp lệ. Vui lòng chọn lại.' })
  allowFreeAccessory?: boolean;

  @ApiPropertyOptional({ description: 'Từ khóa tìm kiếm theo tên, mã hoặc mô tả' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'Lọc theo slug, mã hoặc id danh mục' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({ example: 'S', description: 'Lọc theo tên kích cỡ', maxLength: 100 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Kích thước nhập chưa hợp lệ. Vui lòng kiểm tra lại.' })
  @MaxLength(100, { message: 'Tên kích thước không được dài quá 100 ký tự.' })
  size?: string;

  @ApiPropertyOptional({ example: 'Trắng', description: 'Lọc theo tên màu sắc', maxLength: 100 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Màu sắc nhập chưa hợp lệ. Vui lòng kiểm tra lại.' })
  @MaxLength(100, { message: 'Tên màu sắc không được dài quá 100 ký tự.' })
  color?: string;

  @ApiPropertyOptional({
    example: 'newest',
    enum: ['newest', 'name_asc', 'name_desc'],
    description: 'Thứ tự sắp xếp sản phẩm',
  })
  @IsOptional()
  @IsIn(['newest', 'name_asc', 'name_desc'])
  sort?: 'newest' | 'name_asc' | 'name_desc';

  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
