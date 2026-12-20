import { z } from 'zod';

export const createProductSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  price: z.number().int().positive(),
  count: z.number().int().nonnegative(),
  image: z.url().optional(),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
