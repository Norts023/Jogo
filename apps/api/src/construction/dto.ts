import { IsInt, IsPositive, IsUUID } from 'class-validator';

export class StartBuildDto {
  @IsUUID()
  landSlotId!: string;

  @IsInt()
  @IsPositive()
  buildingTypeId!: number;
}
