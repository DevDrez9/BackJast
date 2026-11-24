import { BolivianDepartment } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateProductDto } from './create-product.dto';

describe('CreateProductDto imageUrls', () => {
  const localhostUrl = 'http://localhost:3003/uploads/products/photo.webp';

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function validateImageUrl(imageUrl: string, nodeEnv: string) {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: nodeEnv });
    const dto = plainToInstance(CreateProductDto, {
      title: 'Teléfono',
      description: 'Teléfono nuevo',
      price: 100,
      stockAvailable: 1,
      department: BolivianDepartment.LA_PAZ,
      city: 'El Alto',
      subcategoryId: 'telefonos',
      imageUrls: [imageUrl],
    });
    return validateSync(dto);
  }

  it('accepts a localhost upload URL in development', () => {
    expect(validateImageUrl(localhostUrl, 'development')).toEqual([]);
  });

  it.each([
    ['esto no es una URL', 'development'],
    [localhostUrl, 'production'],
  ])('rejects %s in %s', (url, nodeEnv) => {
    const errors = validateImageUrl(url, nodeEnv);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      property: 'imageUrls',
      constraints: { isUrl: 'Cada imagen debe ser una URL válida' },
    });
  });

  it('accepts a public HTTPS upload URL in production', () => {
    expect(
      validateImageUrl('https://cdn.example.com/uploads/photo.webp', 'production'),
    ).toEqual([]);
  });
});
