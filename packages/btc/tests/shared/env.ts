import { BtcAssetsApi } from '@rgbpp-sdk/service';
import { DataSource, NetworkType, networkTypeToConfig } from '../../src';
import { createAccount } from './utils';

export const networkType = NetworkType.TESTNET;
export const config = networkTypeToConfig(networkType);
export const network = config.network;

// The public BTC Assets API needs no JWT, so without VITE_BTC_SERVICE_TOKEN (e.g. a PR from a fork has no secrets)
// the SDK generates a token from the app/domain on the first request
export const service = process.env.VITE_BTC_SERVICE_TOKEN
  ? BtcAssetsApi.fromToken(
      process.env.VITE_BTC_SERVICE_URL!,
      process.env.VITE_BTC_SERVICE_TOKEN,
      process.env.VITE_BTC_SERVICE_ORIGIN,
    )
  : new BtcAssetsApi({
      url: process.env.VITE_BTC_SERVICE_URL!,
      app: 'btc-test-app',
      domain: 'btc-test.app',
      origin: 'https://btc-test.app',
    });

export const source = new DataSource(service, networkType);

export const accounts = {
  charlie: createAccount({
    privateKey: '8d3c23d340ac0841e6c3b58a9bbccb9a28e94ab444f972cff35736fa2fcf9f3f',
    network,
  }),
};
