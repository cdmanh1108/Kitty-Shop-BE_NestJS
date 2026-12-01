import { ApiProperty, IntersectionType, PickType } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { WebEmailDto, WebVerifyOtpDto } from './web-auth.dto';

class WebNewPasswordDto {
  @ApiProperty({ format: 'password', minLength: 8, maxLength: 64 })
  @IsString()
  @Length(8, 64)
  newPassword!: string;
}

export class WebPasswordResetDto extends IntersectionType(
  WebEmailDto,
  IntersectionType(WebNewPasswordDto, PickType(WebVerifyOtpDto, ['otp'] as const)),
) {}

export class WebPasswordChangeDto extends WebNewPasswordDto {
  @ApiProperty({ format: 'password', minLength: 8, maxLength: 64 })
  @IsString()
  @Length(8, 64)
  currentPassword!: string;
}

export class WebResetRequestedDto {
  @ApiProperty({ type: 'integer', minimum: 1 })
  retryAfterSeconds!: number;
}

export class WebAccountActionDto {
  @ApiProperty({ enum: [true] }) success!: boolean;
}
