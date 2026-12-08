import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class TakeLoanDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountCents!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  installments!: number;
}
