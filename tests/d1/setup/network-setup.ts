import { setupNetwork } from '@msw/cloudflare';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll } from 'vitest';

export interface InterceptedOutboundRequest {
  method: string;
  url: string;
}

export const network = setupNetwork();
export let networkSetupExecuted = false;

const interceptedUnmatchedRequests: InterceptedOutboundRequest[] = [];

export const defaultFailClosedHandler = http.all('*', ({ request }) => {
  interceptedUnmatchedRequests.push({
    method: request.method,
    url: request.url,
  });
  return HttpResponse.error();
});

export function getInterceptedUnmatchedRequests(): ReadonlyArray<InterceptedOutboundRequest> {
  return [...interceptedUnmatchedRequests];
}

export function clearInterceptedUnmatchedRequests(): void {
  interceptedUnmatchedRequests.length = 0;
}

beforeAll(() => {
  network.enable();
  network.use(defaultFailClosedHandler);
  networkSetupExecuted = true;
});

afterEach(() => {
  network.resetHandlers();
  network.use(defaultFailClosedHandler);
});

afterAll(() => {
  network.disable();
  networkSetupExecuted = false;
});
