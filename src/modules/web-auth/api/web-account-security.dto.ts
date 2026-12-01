import { ApiProperty, IntersectionType, PickType } from '@nestjs/swagger';
import { IsString, IsUUID, Length } from 'class-validator';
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

export class WebRevokeSessionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  sessionId!: string;
}

export class WebResetRequestedDto {
  @ApiProperty({ type: 'integer', minimum: 1 })
  retryAfterSeconds!: number;
}

export class WebAccountActionDto {
  @ApiProperty({ enum: [true] }) success!: boolean;
}

export class WebSessionDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty() device!: string;
  @ApiProperty() current!: boolean;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time' }) refreshedAt!: string;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt!: string;
}

export class WebSessionsDto {
  @ApiProperty({ type: [WebSessionDto] }) sessions!: WebSessionDto[];
}
