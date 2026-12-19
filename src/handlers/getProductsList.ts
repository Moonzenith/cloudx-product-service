import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  paginateScan,
  type ScanCommandOutput,
} from '@aws-sdk/lib-dynamodb';

function requireTable(name: 'PRODUCTS_TABLE' | 'STOCK_TABLE') {
  const tableName = process.env[name];
  if (!tableName) {
    throw new Error(`Set ${name}`);
  }
  return tableName;
}

const productsTable = requireTable('PRODUCTS_TABLE');
const stockTable = requireTable('STOCK_TABLE');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

async function scanAll(tableName: string) {
  const items: NonNullable<ScanCommandOutput['Items']> = [];

  for await (const page of paginateScan(
    { client: db },
    { TableName: tableName },
  )) {
    items.push(...(page.Items ?? []));
  }

  return items;
}

export async function handler() {
  const [products, stockItems] = await Promise.all([
    scanAll(productsTable),
    scanAll(stockTable),
  ]);

  const stockById = new Map(
    stockItems.map(({ product_id, count }) => [product_id, count] as const),
  );
  const catalog = products.map((product) => ({
    ...product,
    count: stockById.get(product.id) ?? 0,
  }));

  return {
    headers: {
      'Content-Type': 'application/json',
    },
    statusCode: 200,
    body: JSON.stringify(catalog),
  };
}
