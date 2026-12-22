import { BtcAssetsApi } from '@rgbpp-sdk/service';
import { DataSource, NetworkType, networkTypeToConfig } from '../../src';
import { createAccount } from './utils';

export const networkType = NetworkType.TESTNET;
export const config = networkTypeToConfig(networkType);
export const network = config.network;

// The token is optional: the public BTC Assets API needs no JWT, so without VITE_BTC_SERVICE_TOKEN
// (e.g. a PR from a fork has no secrets) the requests are sent without a token
export const service = new BtcAssetsApi({
  url: process.env.VITE_BTC_SERVICE_URL!,
  token: process.env.VITE_BTC_SERVICE_TOKEN || undefined,
  origin: process.env.VITE_BTC_SERVICE_ORIGIN || undefined,
});

export const source = new DataSource(service, networkType);

export const accounts = {
  charlie: createAccount({
    privateKey: '8d3c23d340ac0841e6c3b58a9bbccb9a28e94ab444f972cff35736fa2fcf9f3f',
    network,
  }),
};
