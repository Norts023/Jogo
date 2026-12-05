import { IsNotEmpty, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateCompanyDto {
  @IsString()
  @Matches(/^[a-z0-9-]{2,40}$/, { message: 'Reino inválido' })
  realmSlug!: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(3, { message: 'O nome precisa ter entre 3 e 40 caracteres' })
  @MaxLength(40, { message: 'O nome precisa ter entre 3 e 40 caracteres' })
  name!: string;
}
