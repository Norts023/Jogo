import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Min } from 'class-validator';

const SLUG = /^[a-z0-9_-]{2,40}$/;

export class StockDto {
  @IsUUID()
  buildingId!: string;

  @IsString()
  @Matches(SLUG, { message: 'Recurso inválido' })
  resourceSlug!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  pricePerUnit!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quantityToShelf?: number;
}

export class WithdrawDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;
}
