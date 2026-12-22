import pickBy from 'lodash/pickBy.js';
import { isDomain } from '../utils';
import { BtcAssetsApiError, ErrorCodes } from '../error';
import {
  BaseApis,
  BaseApiRequestOptions,
  BtcAssetsApiBaseProps,
  BtcAssetsApiToken,
  BtcAssetsApiContext,
  Json,
} from '../types';

export class BtcAssetsApiBase implements BaseApis {
  public url: string;
  public app?: string;
  public domain?: string;
  public origin?: string;
  private token?: string;

  /**
   * The token is optional: a service that requires no JWT (e.g. the public BTC Assets API) only needs the `url`.
   * - With a `token`, every request sends it in the `authorization` header.
   * - With an `app` and a `domain` but no `token`, a token is generated from them before the first request.
   * - With none of them, requests are sent without the `authorization` header.
   */
  constructor(props: BtcAssetsApiBaseProps) {
    this.url = props.url;
    this.app = props.app;
    this.domain = props.domain;
    this.origin = props.origin;
    this.token = props.token;

    // Validation
    if (this.domain && !isDomain(this.domain, true)) {
      throw BtcAssetsApiError.withComment(ErrorCodes.ASSETS_API_INVALID_PARAM, 'domain');
    }
  }

  async request<T>(route: string, options?: BaseApiRequestOptions): Promise<T> {
    const { requireToken = true, allow404 = false, method = 'GET', headers, params, ...otherOptions } = options ?? {};
    // The token is optional. Generate one only if the client was given an app/domain to generate it from;
    // with only one of the two, generateToken() throws as the client is misconfigured.
    // A client with neither a token nor an app/domain sends the request without the authorization header.
    if (requireToken && !this.token && (this.app || this.domain)) {
      await this.init();
    }

    const pickedParams = pickBy(params, (val) => val !== undefined);
    const packedParams = params ? '?' + new URLSearchParams(pickedParams).toString() : '';
    const url = `${this.url}${route}${packedParams}`;
    // The headers of the request replace the default ones
    const requestHeaders = toHeaders(headers);
    if (this.token && !requestHeaders.has('authorization')) {
      requestHeaders.set('authorization', `Bearer ${this.token}`);
    }
    if (this.origin && !requestHeaders.has('origin')) {
      requestHeaders.set('origin', this.origin);
    }
    const res = await fetch(url, {
      method,
      headers: requestHeaders,
      ...otherOptions,
    } as RequestInit);

    let text: string | undefined;
    let json: Json | undefined;
    let ok: boolean = false;
    try {
      text = await res.text();
      json = JSON.parse(text);
      ok = json?.ok ?? res.ok ?? false;
    } catch {
      // do nothing
    }

    let comment: string | undefined;
    const status = res.status;
    const context: BtcAssetsApiContext = {
      request: {
        url,
        params,
        body: tryParseBody(otherOptions.body),
      },
      response: {
        status,
        data: json ?? text,
      },
    };

    if (!json) {
      comment = text ? `(${status}) ${text}` : `${status}`;
    }
    if (json && !ok) {
      const code = json.code ?? json.statusCode ?? json.error?.error?.code ?? res.status;
      const message = json.message ?? (typeof json.error === 'string' ? json.error : json.error?.error?.message);
      if (message) {
        comment = code ? `(${code}) ${message}` : message;
      } else {
        comment = JSON.stringify(json);
      }
    }

    if (status === 200 && !json) {
      throw BtcAssetsApiError.withComment(ErrorCodes.ASSETS_API_RESPONSE_DECODE_ERROR, comment, context);
    }
    if (status === 401) {
      throw BtcAssetsApiError.withComment(ErrorCodes.ASSETS_API_UNAUTHORIZED, comment, context);
    }
    if (status === 404 && !allow404) {
      throw BtcAssetsApiError.withComment(ErrorCodes.ASSETS_API_RESOURCE_NOT_FOUND, comment, context);
    }
    if (status !== 200 && status !== 404 && !allow404) {
      throw BtcAssetsApiError.withComment(ErrorCodes.ASSETS_API_RESPONSE_ERROR, comment, context);
    }
    if (status === 404 && allow404) {
      return undefined as T;
    }

    return json! as T;
  }

  async post<T>(route: string, options?: BaseApiRequestOptions): Promise<T> {
    const headers = toHeaders(options?.headers);
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    return this.request(route, {
      method: 'POST',
      ...options,
      headers,
    } as BaseApiRequestOptions);
  }

  async generateToken() {
    if (!this.app || !this.domain) {
      throw BtcAssetsApiError.withComment(ErrorCodes.ASSETS_API_INVALID_PARAM, 'app, domain');
    }

    return this.post<BtcAssetsApiToken>('/token/generate', {
      requireToken: false,
      body: JSON.stringify({
        app: this.app!,
        domain: this.domain!,
      }),
    });
  }

  async init(force?: boolean) {
    // If the token exists and not a force action, do nothing
    if (this.token && !force) {
      return;
    }

    const token = await this.generateToken();
    this.token = token.token;
  }
}

/**
 * The headers of a request, which are given as an object, a Headers or a list of pairs.
 * A key of an object without a value is left out: Headers would send it as the string "undefined".
 */
function toHeaders(headers?: HeadersInit): Headers {
  // A Headers (of any implementation, e.g. of node-fetch) and a list of pairs are iterable: only an object is filtered
  const isIterable = !!headers && typeof (headers as Iterable<unknown>)[Symbol.iterator] === 'function';
  if (headers && !isIterable) {
    // Only the own properties, as an object spread and Headers do: pickBy() would also take the inherited ones
    const entries = Object.entries(headers as Record<string, string | undefined>);
    return new Headers(entries.filter((entry): entry is [string, string] => entry[1] !== undefined));
  }
  return new Headers(headers);
}

function tryParseBody(body: unknown): Record<string, unknown> | undefined {
  try {
    return typeof body === 'string' ? JSON.parse(body) : undefined;
  } catch {
    return undefined;
  }
}
