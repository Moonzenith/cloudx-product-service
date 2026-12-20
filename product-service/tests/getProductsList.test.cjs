const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');

test('joins every products page with every stock page by ID', async (t) => {
  const previousTables = {
    PRODUCTS_TABLE: process.env.PRODUCTS_TABLE,
    STOCK_TABLE: process.env.STOCK_TABLE,
  };
  process.env.PRODUCTS_TABLE = 'products-test';
  process.env.STOCK_TABLE = 'stock-test';
  t.after(() => {
    for (const [name, value] of Object.entries(previousTables)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const send = t.mock.method(
    DynamoDBDocumentClient.prototype,
    'send',
    async ({ input }) => {
      if (input.TableName === 'products-test') {
        if (!input.ExclusiveStartKey) {
          return { Items: [{ id: 'a' }], LastEvaluatedKey: { id: 'a' } };
        }
        assert.deepEqual(input.ExclusiveStartKey, { id: 'a' });
        return { Items: [{ id: 'b' }, { id: 'c' }] };
      }

      assert.equal(input.TableName, 'stock-test');
      if (!input.ExclusiveStartKey) {
        return {
          Items: [{ product_id: 'b', count: 0 }],
          LastEvaluatedKey: { product_id: 'b' },
        };
      }
      if (input.ExclusiveStartKey.product_id === 'b') {
        return { LastEvaluatedKey: { product_id: 'empty' } };
      }
      assert.deepEqual(input.ExclusiveStartKey, { product_id: 'empty' });
      return { Items: [{ product_id: 'a', count: 7 }] };
    },
  );

  const { handler } = require('../src/handlers/getProductsList.ts');
  const response = await handler();

  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), [
    { id: 'a', count: 7 },
    { id: 'b', count: 0 },
    { id: 'c', count: 0 },
  ]);
  assert.equal(send.mock.callCount(), 5);
});
