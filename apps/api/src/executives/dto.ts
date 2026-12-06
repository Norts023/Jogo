import { IsString, Matches } from 'class-validator';

export class HireExecutiveDto {
  @IsString()
  @Matches(/^[a-z0-9_-]{2,40}$/, { message: 'Cargo inválido' })
  roleSlug!: string;
}
