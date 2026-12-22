// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

export interface BaseApis {
  request<T>(route: string, options?: BaseApiRequestOptions): Promise<T>;
  post<T>(route: string, options?: BaseApiRequestOptions): Promise<T>;
  generateToken(): Promise<BtcAssetsApiToken>;
  init(force?: boolean): Promise<void>;
}

export interface BtcAssetsApiBaseProps {
  // URL of the service
  url: string;
  // Optional, the JWT to access the service; a service that requires no JWT only needs the `url`
  token?: string;
  // Optional, the URL to send in the `origin` header, it should match the domain of the token (required in Node.js)
  origin?: string;
  // Optional, the app name to generate a token from, when no `token` is given; used together with `domain`
  app?: string;
  // Optional, the app domain to generate a token from, when no `token` is given; used together with `app`
  domain?: string;
}

export interface BaseApiRequestOptions extends RequestInit {
  params?: Json;
  method?: 'GET' | 'POST';
  // Default to true: if the client has no token but has an app/domain, generate a token before the request.
  // A client with neither a token nor an app/domain sends the request without a token either way.
  requireToken?: boolean;
  allow404?: boolean;
}

export interface BtcAssetsApiToken {
  token: string;
}

export interface BtcAssetsApiContext {
  request: {
    url: string;
    body?: Json;
    params?: Json;
  };
  response: {
    status: number;
    data?: Json | string;
  };
}
