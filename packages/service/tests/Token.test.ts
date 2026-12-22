import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BtcAssetsApi, ErrorCodes, ErrorMessages } from '../src';

// These tests mock fetch(), so they assert what the client sends without depending on a live service
describe('BtcAssetsApi token', () => {
  const url = 'https://btc-assets-api.test';
  const generatedToken = 'generated-token';

  interface SentRequest {
    url: string;
    method: string;
    // The headers as fetch() sends them, e.g. a header with an `undefined` value is sent as the string "undefined"
    headers: Headers;
    body?: unknown;
  }
  let requests: SentRequest[];

  beforeEach(() => {
    requests = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const request: SentRequest = {
          url: input,
          method: init?.method ?? 'GET',
          headers: new Headers(init?.headers),
          body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        };
        requests.push(request);

        const isTokenRoute = request.url === `${url}/token/generate`;
        return new Response(JSON.stringify(isTokenRoute ? { token: generatedToken } : { chain: 'test' }), {
          status: 200,
        });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Request without a token, if the client has only a URL', async () => {
    const service = new BtcAssetsApi({ url });

    const info = await service.getBtcBlockchainInfo();
    expect(info.chain).toBe('test');

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(`${url}/bitcoin/v1/info`);
    expect(requests[0].headers.has('authorization')).toBe(false);
    expect(requests[0].headers.has('origin')).toBe(false);
    expect(requests.some((request) => request.url.includes('/token/generate'))).toBe(false);
  });
  it('Request without a token, if the given token is empty', async () => {
    // e.g. the token is read from an environment variable that is not set
    const service = BtcAssetsApi.fromToken(url, '', 'https://btc-test.app');

    await service.getBtcBlockchainInfo();
    await service.post('/bitcoin/v1/transaction', { body: JSON.stringify({ txhex: '00' }) });

    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.url)).toEqual([`${url}/bitcoin/v1/info`, `${url}/bitcoin/v1/transaction`]);
    for (const request of requests) {
      expect(request.headers.has('authorization')).toBe(false);
      expect(request.headers.get('origin')).toBe('https://btc-test.app');
    }
  });
  it('Request with the given token', async () => {
    const service = BtcAssetsApi.fromToken(url, 'given-token', 'https://btc-test.app');

    await service.getBtcBlockchainInfo();

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(`${url}/bitcoin/v1/info`);
    expect(requests[0].headers.get('authorization')).toBe('Bearer given-token');
    expect(requests[0].headers.get('origin')).toBe('https://btc-test.app');
  });
  it('Request with the given token, and never generate one', async () => {
    const service = new BtcAssetsApi({
      url,
      token: 'given-token',
      app: 'btc-test-app',
      domain: 'btc-test.app',
    });

    await service.init();
    await service.getBtcBlockchainInfo();

    expect(requests).toHaveLength(1);
    expect(requests[0].headers.get('authorization')).toBe('Bearer given-token');
    expect(requests[0].headers.has('origin')).toBe(false);
  });
  it('Generate a token before the first request, if the client has an app/domain', async () => {
    const service = new BtcAssetsApi({
      url,
      app: 'btc-test-app',
      domain: 'btc-test.app',
      origin: 'https://btc-test.app',
    });

    await service.getBtcBlockchainInfo();
    await service.getBtcBlockchainInfo();

    // The token is generated once, then reused
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      `POST ${url}/token/generate`,
      `GET ${url}/bitcoin/v1/info`,
      `GET ${url}/bitcoin/v1/info`,
    ]);
    expect(requests[0].body).toEqual({ app: 'btc-test-app', domain: 'btc-test.app' });
    expect(requests[0].headers.has('authorization')).toBe(false);
    expect(requests[0].headers.get('origin')).toBe('https://btc-test.app');
    expect(requests[1].headers.get('authorization')).toBe(`Bearer ${generatedToken}`);
    expect(requests[2].headers.get('authorization')).toBe(`Bearer ${generatedToken}`);
  });
  it('Skip generating a token for a request with "requireToken: false"', async () => {
    const service = new BtcAssetsApi({
      url,
      app: 'btc-test-app',
      domain: 'btc-test.app',
    });

    await service.request('/bitcoin/v1/info', { requireToken: false });

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(`${url}/bitcoin/v1/info`);
    expect(requests[0].headers.has('authorization')).toBe(false);
  });
  it('Throw if the client has only one of the "app" and "domain" params', async () => {
    const expectedError = `${ErrorMessages[ErrorCodes.ASSETS_API_INVALID_PARAM]}: app, domain`;

    const serviceWithoutApp = new BtcAssetsApi({ url, domain: 'btc-test.app' });
    await expect(serviceWithoutApp.getBtcBlockchainInfo()).rejects.toThrow(expectedError);

    const serviceWithoutDomain = new BtcAssetsApi({ url, app: 'btc-test-app' });
    await expect(serviceWithoutDomain.getBtcBlockchainInfo()).rejects.toThrow(expectedError);

    expect(requests).toHaveLength(0);
  });
  it('Throw on generateToken() and init(), if the client has only a URL', async () => {
    const expectedError = `${ErrorMessages[ErrorCodes.ASSETS_API_INVALID_PARAM]}: app, domain`;
    const service = new BtcAssetsApi({ url });

    await expect(service.generateToken()).rejects.toThrow(expectedError);
    await expect(service.init()).rejects.toThrow(expectedError);

    expect(requests).toHaveLength(0);
  });
  it('Keep the headers of the request', async () => {
    const service = BtcAssetsApi.fromToken(url, 'given-token');

    await service.post('/bitcoin/v1/transaction', {
      body: JSON.stringify({ txhex: '00' }),
      headers: { 'x-test': 'test' },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('POST');
    expect(requests[0].headers.get('content-type')).toBe('application/json');
    expect(requests[0].headers.get('x-test')).toBe('test');
    expect(requests[0].headers.get('authorization')).toBe('Bearer given-token');
    expect(requests[0].headers.has('origin')).toBe(false);
  });

  const headerNames = (headers: Headers) => {
    const names: string[] = [];
    headers.forEach((_, name) => names.push(name));
    return names.sort();
  };

  // A Headers of another implementation (e.g. of node-fetch or cross-fetch): not an instance of the global Headers,
  // and it keeps its entries under a symbol, as node-fetch does
  const ENTRIES = Symbol('entries');
  class OtherHeaders {
    private [ENTRIES]: Record<string, string>;
    constructor(headers: Record<string, string>) {
      this[ENTRIES] = { ...headers };
    }
    *[Symbol.iterator]() {
      yield* Object.entries(this[ENTRIES]);
    }
  }

  // The headers of a request are a HeadersInit: an object, a Headers or a list of pairs
  const headerForms: [string, (headers: Record<string, string>) => HeadersInit][] = [
    ['an object', (headers) => headers],
    ['a Headers', (headers) => new Headers(headers)],
    ['a Headers of another implementation', (headers) => new OtherHeaders(headers) as unknown as HeadersInit],
    ['a list of pairs', (headers) => Object.entries(headers)],
  ];
  describe.each(headerForms)('with the headers of the request as %s', (_, toHeaders) => {
    it('Keep the headers of a GET request', async () => {
      const service = BtcAssetsApi.fromToken(url, 'given-token', 'https://btc-test.app');

      await service.request('/bitcoin/v1/info', { headers: toHeaders({ 'x-test': 'test' }) });

      expect(requests).toHaveLength(1);
      expect(headerNames(requests[0].headers)).toEqual(['authorization', 'origin', 'x-test']);
      expect(requests[0].headers.get('x-test')).toBe('test');
      expect(requests[0].headers.get('authorization')).toBe('Bearer given-token');
      expect(requests[0].headers.get('origin')).toBe('https://btc-test.app');
    });
    it('Keep the headers of a POST request', async () => {
      const service = BtcAssetsApi.fromToken(url, 'given-token');

      await service.post('/bitcoin/v1/transaction', {
        body: JSON.stringify({ txhex: '00' }),
        headers: toHeaders({ 'x-test': 'test' }),
      });

      expect(requests).toHaveLength(1);
      expect(headerNames(requests[0].headers)).toEqual(['authorization', 'content-type', 'x-test']);
      expect(requests[0].headers.get('x-test')).toBe('test');
      expect(requests[0].headers.get('content-type')).toBe('application/json');
      expect(requests[0].headers.get('authorization')).toBe('Bearer given-token');
    });
    it('Let the headers of the request replace the default ones, whatever the case of their names', async () => {
      const service = BtcAssetsApi.fromToken(url, 'given-token', 'https://btc-test.app');

      await service.post('/bitcoin/v1/transaction', {
        body: JSON.stringify({ txhex: '00' }),
        headers: toHeaders({
          Authorization: 'Bearer request-token',
          Origin: 'https://other.app',
          'content-type': 'application/json; charset=utf-8',
        }),
      });

      expect(requests).toHaveLength(1);
      expect(headerNames(requests[0].headers)).toEqual(['authorization', 'content-type', 'origin']);
      expect(requests[0].headers.get('authorization')).toBe('Bearer request-token');
      expect(requests[0].headers.get('origin')).toBe('https://other.app');
      expect(requests[0].headers.get('content-type')).toBe('application/json; charset=utf-8');
    });
  });
  it('Send only the own properties of a headers object', async () => {
    const service = BtcAssetsApi.fromToken(url, 'configured-token');
    // As an object spread and Headers do: the inherited properties are not headers of the request
    const headers = Object.assign(Object.create({ authorization: 'Bearer inherited', 'x-inherited': 'yes' }), {
      'x-test': 'yes',
    });

    await service.request('/bitcoin/v1/info', { headers });
    await service.post('/bitcoin/v1/transaction', { body: JSON.stringify({ txhex: '00' }), headers });

    expect(requests).toHaveLength(2);
    expect(headerNames(requests[0].headers)).toEqual(['authorization', 'x-test']);
    expect(headerNames(requests[1].headers)).toEqual(['authorization', 'content-type', 'x-test']);
    for (const request of requests) {
      expect(request.headers.get('authorization')).toBe('Bearer configured-token');
    }
  });
  it('Leave out a header of the request that has no value', async () => {
    const service = BtcAssetsApi.fromToken(url, 'given-token');

    await service.request('/bitcoin/v1/info', {
      headers: { 'x-test': undefined, 'x-other': 'other' } as unknown as HeadersInit,
    });

    expect(requests).toHaveLength(1);
    expect(headerNames(requests[0].headers)).toEqual(['authorization', 'x-other']);
  });
});
