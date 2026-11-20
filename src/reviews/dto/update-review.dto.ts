import { PartialType } from '@nestjs/swagger';
import { CreateReviewDto } from './create-review.dto';

// PartialType conserva los validadores de CreateReviewDto pero los vuelve
// opcionales (mismo patrón que UpdateProductDto) — así se puede mandar solo
// `rating`, solo `comment`, o ambos.
export class UpdateReviewDto extends PartialType(CreateReviewDto) {}
