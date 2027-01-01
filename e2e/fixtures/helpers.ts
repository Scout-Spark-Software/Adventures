import { expect, type APIRequestContext } from '@playwright/test';

export function getHikeId() {
  const id = process.env.TEST_HIKE_ID;
  if (!id) throw new Error('TEST_HIKE_ID not set in .env.test');
  return id;
}

export function getCampingId() {
  const id = process.env.TEST_CAMPING_ID;
  if (!id) throw new Error('TEST_CAMPING_ID not set in .env.test');
  return id;
}

// The test hike is configured by slug, but notes and ratings are stored against its ID
export async function getHikeUuid(request: APIRequestContext): Promise<string> {
  const response = await request.get(`/api/hikes/${getHikeId()}`);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).id;
}
