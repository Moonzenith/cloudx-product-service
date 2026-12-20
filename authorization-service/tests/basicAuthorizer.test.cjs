const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const { handler } = require('../src/handlers/basicAuthorizer.ts');

const methodArn = 'arn:aws:execute-api:us-east-1:111111111111:example/task7/GET/import';
const original = process.env.Moonzenith;
const fixture = 'TEST_PASSWORD';
const basic = (value) => 'Basic ' + Buffer.from(value).toString('base64');
const invoke = (authorizationToken) => handler({ type: 'TOKEN', authorizationToken, methodArn });
const effect = async (token, expected) => {
  const response = await invoke(token);
  assert.deepEqual(response.policyDocument.Statement, [
    { Action: 'execute-api:Invoke', Effect: expected, Resource: methodArn },
  ]);
  assert.equal(response.principalId, expected === 'Allow' ? 'Moonzenith' : 'anonymous');
};

beforeEach(() => { process.env.Moonzenith = fixture; });
afterEach(() => {
  if (original === undefined) delete process.env.Moonzenith;
  else process.env.Moonzenith = original;
});

test('absent token signals Unauthorized', async () => {
  await assert.rejects(invoke(''), /Unauthorized/);
});
test('rejects a wrong authentication scheme', () => effect('Bearer abc', 'Deny'));
test('rejects a wrong username', () => effect(basic('other:' + fixture), 'Deny'));
test('rejects a wrong password', () => effect(basic('Moonzenith:wrong'), 'Deny'));
test('allows the required test fixture, scoped to the requested ARN', () => effect(basic('Moonzenith:' + fixture), 'Allow'));
test('allows a password containing a colon', async () => {
  process.env.Moonzenith = fixture + ':example';
  await effect(basic('Moonzenith:' + process.env.Moonzenith), 'Allow');
});
test('rejects trailing header text', () => effect(basic('Moonzenith:' + fixture) + ' extra', 'Deny'));
test('rejects noncanonical base64', () => effect(basic('Moonzenith:' + fixture) + '!', 'Deny'));
test('fails closed if the configured environment variable is absent', async () => {
  delete process.env.Moonzenith;
  await effect(basic('Moonzenith:'), 'Deny');
});
