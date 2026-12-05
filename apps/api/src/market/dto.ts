import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

const SLUG = /^[a-z0-9_-]{2,40}$/;

export class CreateOrderDto {
  @IsString()
  @Matches(SLUG, { message: 'Recurso inválido' })
  resourceSlug!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  quality?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  pricePerUnit!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class BuyDto {
  @IsString()
  @Matches(SLUG, { message: 'Recurso inválido' })
  resourceSlug!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  minQuality?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class BookQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  quality?: number;
}

export class HistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;
}
