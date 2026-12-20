import {
  APIGatewayTokenAuthorizerEvent,
  APIGatewayAuthorizerResult
} from 'aws-lambda';

function generatePolicy(
  principalId: string,
  effect: 'Allow' | 'Deny',
  resource: string,
): APIGatewayAuthorizerResult {
  return {
    principalId,
    policyDocument: {
      Version: '2012-10-17',
      Statement: [
        {
          Action: 'execute-api:Invoke',
          Effect: effect,
          Resource: resource,
        },
      ],
    },
  };
}

export async function handler(event: APIGatewayTokenAuthorizerEvent): Promise<APIGatewayAuthorizerResult> {
  const { authorizationToken, methodArn } = event;
  if (!authorizationToken) {
    throw new Error('Unauthorized');
  }

  const [scheme, token, extra] = authorizationToken.split(' ');
  if (scheme?.toLowerCase() !== 'basic' || !token || extra !== undefined) {
    return generatePolicy('anonymous', 'Deny', methodArn);
  }

  const buffer = Buffer.from(token, 'base64');
  if (buffer.toString('base64') !== token) {
    return generatePolicy('anonymous', 'Deny', methodArn);
  }
  const decodedToken = buffer.toString('utf8');
  const separator = decodedToken.indexOf(':');
  if (separator <= 0) {
    return generatePolicy('anonymous', 'Deny', methodArn);
  }

  const username = decodedToken.slice(0, separator);
  const password = decodedToken.slice(separator + 1);
  const expected = process.env.Moonzenith;

  const valid =
    Boolean(expected) && username === 'Moonzenith' && password === expected;

  return generatePolicy(
    valid ? username : 'anonymous',
    valid ? 'Allow' : 'Deny',
    methodArn,
  );

}
