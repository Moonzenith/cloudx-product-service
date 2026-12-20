import { randomUUID } from 'node:crypto';


import { createProductSchema } from '../schemas/createProduct';
import { persistProduct } from '../services/persistProduct';

function jsonResponse(statusCode: number, body: unknown) {
  return {
    headers: { 'Content-Type': 'application/json' },
    statusCode,
    body: JSON.stringify(body),
  };
}

export async function handler(event: { body?: string }) {
  if (!event.body) {
    return jsonResponse(400, { message: 'Request body is required' });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(event.body);
  } catch {
    return jsonResponse(400, { message: 'Invalid JSON in request body' });
  }

  const result = createProductSchema.safeParse(parsed);
  if (!result.success) {
    return jsonResponse(400, {
      message: 'Invalid product data',
      errors: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  try {
    const productItem = await persistProduct(randomUUID(), result.data);
    return jsonResponse(201, productItem);
  } catch (error) {
    console.error('Error creating product:', error);
    return jsonResponse(500, { message: 'Internal server error' });
  }
}
