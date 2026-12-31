import { IsOptional, IsString } from 'class-validator';

export class ToggleBedrockAddonDto {
  // Left out: the live world.
  @IsOptional()
  @IsString()
  world?: string;
}
