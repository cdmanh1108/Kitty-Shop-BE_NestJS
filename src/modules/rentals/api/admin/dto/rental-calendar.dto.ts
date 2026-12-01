import { ApiProperty, PickType } from '@nestjs/swagger';
import { IsDateString, Matches } from 'class-validator';
import { RentalOrderListItemResDto } from './rental-order.dto';

const zonedDateTime = /T.+(?:Z|[+-]\d{2}:\d{2})$/;

export class RentalCalendarQueryDto {
  @ApiProperty({ format: 'date-time' })
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(zonedDateTime)
  from!: string;

  @ApiProperty({ format: 'date-time' })
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(zonedDateTime)
  until!: string;
}

export class RentalCalendarOrderResDto extends PickType(RentalOrderListItemResDto, [
  'id',
  'orderNumber',
  'rentalStartAt',
  'rentalEndAt',
  'status',
  'itemCount',
  'productCount',
] as const) {
  @ApiProperty() customerName!: string;
}
