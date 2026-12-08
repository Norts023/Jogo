import { Type } from 'class-transformer';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

export class CreateAuctionDto {
  @IsString()
  @Matches(/^[a-z0-9_-]{2,40}$/, { message: 'Recurso inválido' })
  resourceSlug!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(12)
  quality!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  startingPriceCents!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(72)
  durationHours!: number;
}

export class BidDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountCents!: number;
}
