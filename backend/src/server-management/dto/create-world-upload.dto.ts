import { IsInt, IsNotEmpty, IsString, Max, Min } from 'class-validator';
import { MAX_WORLD_ARCHIVE_SIZE } from '../bedrock-worlds.limits';

export class CreateWorldUploadDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsInt()
  @Min(1)
  @Max(MAX_WORLD_ARCHIVE_SIZE)
  size: number;
}
