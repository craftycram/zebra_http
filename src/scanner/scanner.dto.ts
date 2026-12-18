import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Equals,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { BEEPS } from './ssi';

export class DecodeDto {
  @ApiProperty({
    example: '4006381333931',
    description: 'Barcode text (UTF-8)',
  })
  data!: string;
  @ApiProperty({
    example: 'NDAwNjM4MTMzMzkzMQ==',
    description: 'Exact bytes, base64',
  })
  raw!: string;
  @ApiProperty({ example: 'EAN-13' })
  symbology!: string;
  @ApiProperty({ example: 11, description: 'SSI barcode type byte' })
  symbologyId!: number;
  @ApiProperty({ example: '2026-12-18T10:00:00.000Z' })
  timestamp!: string;
}

export class ScannerStatusDto {
  @ApiProperty() connected!: boolean;
  @ApiProperty({ example: '/dev/ttyACM0' }) port!: string;
  @ApiPropertyOptional({ description: 'Why it is not connected' })
  error?: string;
  @ApiPropertyOptional({ enum: ['scan', 'snapshot', 'video'] })
  busy?: string;
  @ApiProperty({
    example: 9900,
    description:
      "Scanner's decode session timeout: default and max for POST /scan",
  })
  scanTimeoutMs!: number;
  @ApiPropertyOptional({ example: 'PAAELS00-005-R01' }) revision?: string;
  @ApiPropertyOptional({ example: 'MS4777-LU000R' }) model?: string;
  @ApiPropertyOptional() serial?: string;
  @ApiPropertyOptional() manufactureDate?: string;
  @ApiPropertyOptional() firmware?: string;
}

export class SuccessDto {
  @ApiProperty() success!: boolean;
}

export class BeepDto {
  @ApiProperty({
    minimum: 0,
    maximum: BEEPS.length - 1,
    description: BEEPS.map((b, i) => `${i}: ${b}`).join(', '),
    example: 1,
  })
  @IsInt()
  @Min(0)
  @Max(BEEPS.length - 1)
  code!: number;
}

export class LedDto {
  @ApiPropertyOptional({
    default: 1,
    description: 'LED bit mask, bit 0 = decode LED',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(255)
  mask?: number;
}

export class ParamWriteDto {
  @ApiProperty({
    example: 1,
    description: '0-255, or up to 65535 for word parameters',
  })
  @IsInt()
  @Min(0)
  @Max(65535)
  value!: number;
  @ApiPropertyOptional({
    default: false,
    description: 'Store across reboots; default is temporary',
  })
  @IsOptional()
  @IsBoolean()
  permanent?: boolean;
}

export class ParamsWriteDto {
  @ApiProperty({
    example: { 'code-128': 1, 140: 2 },
    description: 'Parameter name or number -> value',
  })
  @IsObject()
  values!: Record<string, number>;
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  permanent?: boolean;
}

export class ConfirmDto {
  @ApiProperty({ example: true, description: 'Must be true' })
  @Equals(true, { message: 'set "confirm": true to reset to factory defaults' })
  confirm!: true;
}

export class RawCommandDto {
  @ApiProperty({
    example: 0xa3,
    description: 'SSI opcode, e.g. 163 (0xA3 REQUEST_REVISION)',
  })
  @IsInt()
  @Min(0)
  @Max(255)
  op!: number;
  @ApiPropertyOptional({
    type: [Number],
    example: [],
    description: 'Payload bytes',
  })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(255, { each: true })
  data?: number[];
  @ApiPropertyOptional({
    default: 0,
    description: 'Status byte (bit 3 = permanent)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(255)
  status?: number;
}

export class ScanQueryDto {
  @ApiPropertyOptional({
    description:
      "ms to wait. Default and maximum: the scanner's decode session timeout (parameter 136, at most 9900)",
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(9900)
  timeout?: number;
}

export class LimitQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}
