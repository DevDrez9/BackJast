import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { ChatStage } from '@prisma/client';

export const CHAT_ROLES = ['buyer', 'seller'] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

export class ListChatSessionsQueryDto {
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  archived?: 'true' | 'false';

  @ApiPropertyOptional({
    enum: ChatStage,
    description: 'Filtra por etapa: CONSULTA_NUEVA (nuevo chat), POR_CONCRETAR (en negociación), VENTA_CONCLUIDA (venta concretada), CERRADO_DISPUTA',
  })
  @IsOptional()
  @IsEnum(ChatStage)
  stage?: ChatStage;

  @ApiPropertyOptional({
    enum: CHAT_ROLES,
    description: 'Solo sesiones donde participo como comprador ("buyer") o como vendedor ("seller"). Sin valor: ambas.',
  })
  @IsOptional()
  @IsIn(CHAT_ROLES)
  role?: ChatRole;
}

export class ChatSessionCountsQueryDto {
  @ApiPropertyOptional({ enum: CHAT_ROLES })
  @IsOptional()
  @IsIn(CHAT_ROLES)
  role?: ChatRole;
}
