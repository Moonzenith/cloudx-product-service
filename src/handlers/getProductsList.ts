import { products } from "../products";

export async function handler() {
  return {
    headers: {
      "Content-Type": "application/json",
    },
    statusCode: 200,
    body: JSON.stringify(products),
  };
}
