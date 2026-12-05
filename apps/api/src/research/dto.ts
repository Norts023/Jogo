import { IsString, Matches } from 'class-validator';

export class StartResearchDto {
  @IsString()
  @Matches(/^[a-z0-9_-]{2,40}$/, { message: 'Projeto inválido' })
  projectSlug!: string;
}
