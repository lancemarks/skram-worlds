import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateWorldExportDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  world: string;

  // Set once the player has been told that the server stops for a moment.
  @IsOptional()
  @IsBoolean()
  mayStop?: boolean;
}
