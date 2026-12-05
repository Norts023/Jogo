import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';

const SLUG = /^[a-z0-9_]{2,40}$/;

export class ProductionBodyDto {
  @IsUUID()
  buildingId!: string;

  @IsString()
  @IsNotEmpty()
  @Matches(SLUG, { message: 'Recurso inválido' })
  resourceSlug!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  quality?: number;
}

export class ProductionQuoteQueryDto extends ProductionBodyDto {}
