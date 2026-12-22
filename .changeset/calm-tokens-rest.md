---
'@rgbpp-sdk/service': patch
---

feat: The access token of `BtcAssetsApi` is optional. A client created with only a URL, `new BtcAssetsApi({ url })`, sends its requests without the `authorization` header instead of throwing `ASSETS_API_INVALID_PARAM`, so the public BTC Assets API services can be accessed without a JWT. A given token is still sent with every request, and a client with an `app` and a `domain` but no token still generates a token before its first request; with only one of the two, the requests still throw `ASSETS_API_INVALID_PARAM`. The props of the constructor are exported as `BtcAssetsApiBaseProps`

fix: `BtcAssetsApi` leaves out the `authorization` and `origin` headers when they have no value. They were sent as the string `undefined`, e.g. the `origin` header in Node.js when no `origin` is given, and the `authorization` header of the token generation request

fix: `OfflineBtcAssetsDataSource` sends no request: `request()` and `post()` throw `OFFLINE_DATA_SOURCE_METHOD_NOT_AVAILABLE`. With the token being optional, they would have sent the request to the placeholder URL of the data source

fix: The `headers` of `request()` and `post()` can be a `Headers` or a list of pairs, as `RequestInit` allows, besides an object: they were dropped or sent under wrong names. A header of the request replaces the default one (`authorization`, `origin`, `content-type`) whatever the case of its name
