import { describe, expect, it, vi } from 'vitest';
import { source } from './shared/env';
import {
  ErrorCodes,
  addressToScriptPublicKeyHex,
  createSendBtcBuilder,
  createSendUtxosBuilder,
  getAddressType,
} from '../src';
import { BtcApiTransaction, BtcApiUtxo } from '@rgbpp-sdk/service';

// The status of a confirmed UTXO as the service returns it: without block_hash and block_time, which the type requires
const confirmedStatus = { confirmed: true, block_height: 1 } as BtcApiUtxo['status'];

// These tests query the public BTC assets service
describe('DataSource', { retry: 3, timeout: 30000 }, () => {
  it('Get OP_RETURN output via getOutput()', async () => {
    const output = await source.getOutput('70b250e2a3cc7a33b47f7a4e94e41e1ee2501ce73b393d824db1dd4c872c5348', 0);

    expect(output).toBeDefined();
    expect(output.txid).toBeTypeOf('string');
    expect(output.vout).toBeTypeOf('number');
    expect(output.value).toBeTypeOf('number');
    expect(output.scriptPk).toBeTypeOf('string');
    expect(output).not.toHaveProperty('address');
    expect(output).not.toHaveProperty('addressType');
  });
  it('Get OP_RETURN output via getUtxo()', async () => {
    await expect(() =>
      source.getUtxo('70b250e2a3cc7a33b47f7a4e94e41e1ee2501ce73b393d824db1dd4c872c5348', 0),
    ).rejects.toHaveProperty('code', ErrorCodes.UNSPENDABLE_OUTPUT);
  });
  it.each([
    ['in lower case', (txid: string) => txid],
    ['in upper case', (txid: string) => txid.toUpperCase()],
    ['with the 0x prefix', (txid: string) => `0x${txid}`],
    ['in upper case with the 0x prefix', (txid: string) => `0x${txid.toUpperCase()}`],
    ['in upper case with the 0X prefix', (txid: string) => `0X${txid.toUpperCase()}`],
  ])('getUtxos() normalizes a txid returned %s, and a PSBT can be built from it', async (_, form) => {
    const address = 'tb1qn5kgn70tpwsw4nuxrch8l7qa9nqn4fahxgzjg6';
    const txid = 'ab'.repeat(32);
    const spy = vi
      .spyOn(source.service, 'getBtcUtxos')
      .mockResolvedValue([{ txid: form(txid), vout: 0, value: 100000, status: confirmedStatus }]);
    try {
      const utxos = await source.getUtxos(address);
      expect(utxos.map((utxo) => utxo.txid)).toEqual([txid]);

      const { builder } = await createSendBtcBuilder({
        from: address,
        tos: [{ address, value: 1000 }],
        feeRate: 1,
        source,
      });
      expect(builder.inputs.map((input) => input.utxo.txid)).toEqual([txid]);
      const psbt = builder.toPsbt();
      expect(Buffer.from(psbt.txInputs[0].hash).reverse().toString('hex')).toBe(txid);
    } finally {
      spy.mockRestore();
    }
  });
  it.each([
    ['a repeated prefix', `0x0x${'ab'.repeat(32)}`],
    ['whitespace', `${'ab'.repeat(32)} `],
    ['a wrong length', 'ab'.repeat(31)],
    ['characters that are not hex', 'zz'.repeat(32)],
  ])('getUtxos() rejects a txid with %s instead of repairing it', async (_, txid) => {
    const spy = vi
      .spyOn(source.service, 'getBtcUtxos')
      .mockResolvedValue([{ txid, vout: 0, value: 100000, status: confirmedStatus }]);
    try {
      await expect(source.getUtxos('tb1qn5kgn70tpwsw4nuxrch8l7qa9nqn4fahxgzjg6')).rejects.toHaveProperty(
        'code',
        ErrorCodes.INVALID_UTXO_ID,
      );
    } finally {
      spy.mockRestore();
    }
  });
  describe('isTransactionConfirmed()', () => {
    const address = 'tb1qn5kgn70tpwsw4nuxrch8l7qa9nqn4fahxgzjg6';
    const txid = 'ab'.repeat(32);
    // A service that only knows the txid in lower case, as a case-sensitive one would
    const mockService = () =>
      vi.spyOn(source.service, 'getBtcTransaction').mockImplementation(async (txId: string) => {
        if (txId !== txid) {
          throw new Error(`Not found: ${txId}`);
        }
        return { txid, status: { confirmed: true } } as BtcApiTransaction;
      });

    it.each([
      ['in lower case', txid],
      ['in upper case', txid.toUpperCase()],
      ['with the 0x prefix', `0x${txid}`],
      ['with the 0X prefix', `0X${txid.toUpperCase()}`],
    ])('asks the service for the normalized txid, given it %s', async (_, form) => {
      const spy = mockService();
      try {
        expect(await source.isTransactionConfirmed(form)).toBe(true);
        expect(spy).toHaveBeenCalledWith(txid);

        // The inputs of a transaction are checked before they are added to the builder
        const { builder } = await createSendUtxosBuilder({
          from: address,
          inputs: [
            {
              txid: form,
              vout: 0,
              value: 10000,
              address,
              addressType: getAddressType(address),
              scriptPk: addressToScriptPublicKeyHex(address, source.networkType),
            },
          ],
          outputs: [{ address, value: 9000, fixed: true }],
          onlyConfirmedUtxos: true,
          feeRate: 1,
          source,
        });
        expect(builder.inputs[0].utxo.txid).toBe(txid);
      } finally {
        spy.mockRestore();
      }
    });
    it('rejects an invalid txid without asking the service', async () => {
      const spy = mockService();
      try {
        await expect(source.isTransactionConfirmed(`0x0x${txid}`)).rejects.toHaveProperty(
          'code',
          ErrorCodes.INVALID_UTXO_ID,
        );
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });
  describe('collectSatoshi()', () => {
    const address = 'tb1qn5kgn70tpwsw4nuxrch8l7qa9nqn4fahxgzjg6';
    const totalSatoshi = 546 + 2000 + 1500;
    const nonRgbppSatoshi = 1500;
    const nonRgbppUtxo = 1;
    const totalUtxo = 3;

    it('onlyNonRgbppUtxos = false', async () => {
      const c = await source.collectSatoshi({
        address,
        targetAmount: totalSatoshi,
        onlyNonRgbppUtxos: false,
      });
      expect(c.utxos).toHaveLength(totalUtxo);
      expect(c.satoshi).toEqual(totalSatoshi);
    });
    it('onlyNonRgbppUtxos = true', async () => {
      const c = await source.collectSatoshi({
        address,
        targetAmount: nonRgbppSatoshi,
        onlyNonRgbppUtxos: true,
      });
      expect(c.utxos).toHaveLength(nonRgbppUtxo);
      expect(c.satoshi).toEqual(nonRgbppSatoshi);
    });
    it('Try onlyNonRgbppUtxos = true and targetAmount = totalSatoshi', async () => {
      await expect(() =>
        source.collectSatoshi({
          address,
          targetAmount: totalSatoshi,
          onlyNonRgbppUtxos: true,
        }),
      ).rejects.toThrowError();
    });
    // A data source may return the same UTXO more than once: it must be counted and spent once
    describe.each([
      ['in the same form', (txid: string) => txid],
      ['with the prefix in upper case', (txid: string) => `0X${txid.toUpperCase()}`],
    ])('with a UTXO returned twice, %s', (_, form) => {
      const txidA = 'aa'.repeat(32);
      const txidB = 'bb'.repeat(32);
      const status = confirmedStatus;
      const rows = [
        { txid: txidA, vout: 0, value: 2000, status },
        { txid: form(txidA), vout: 0, value: 2000, status },
        { txid: txidB, vout: 1, value: 3000, status },
      ];
      const expected = [`${txidA}:0`, `${txidB}:1`];
      const ids = (utxos: { txid: string; vout: number }[]) => utxos.map((utxo) => `${utxo.txid}:${utxo.vout}`);

      it('getUtxos() returns it once', async () => {
        const spy = vi.spyOn(source.service, 'getBtcUtxos').mockResolvedValue(rows);
        try {
          expect(ids(await source.getUtxos(address))).toEqual(expected);
        } finally {
          spy.mockRestore();
        }
      });
      it('collectSatoshi() counts it once, and the transaction can be built', async () => {
        const spy = vi.spyOn(source.service, 'getBtcUtxos').mockResolvedValue(rows);
        try {
          const c = await source.collectSatoshi({ address, targetAmount: 3500 });
          expect(ids(c.utxos)).toEqual(expected);
          expect(c.satoshi).toBe(5000);
          expect(c.exceedSatoshi).toBe(1500);

          const { builder } = await createSendBtcBuilder({
            from: address,
            tos: [{ address, value: 3500 }],
            feeRate: 1,
            source,
          });
          expect(ids(builder.inputs.map((input) => input.utxo))).toEqual(expected);
          expect(builder.toPsbt().txInputs).toHaveLength(2);
        } finally {
          spy.mockRestore();
        }
      });
      // e.g. a list from a cache, or from a data source with its own getUtxos(): the txids are as they were given,
      // and whichever form comes first, the collected UTXOs must be usable as inputs
      it.each([
        ['the given form first', [0, 1, 2]],
        ['the other form first', [1, 0, 2]],
      ])('collectSatoshi() counts it once when the UTXO list itself has it twice, %s', async (_, order) => {
        const spy = vi.spyOn(source, 'getUtxos').mockResolvedValue(
          order.map((i) => ({
            txid: rows[i].txid,
            vout: rows[i].vout,
            value: rows[i].value,
            address,
            addressType: getAddressType(address),
            scriptPk: addressToScriptPublicKeyHex(address, source.networkType),
          })),
        );
        try {
          const c = await source.collectSatoshi({ address, targetAmount: 3500 });
          expect(ids(c.utxos)).toEqual(expected);
          expect(c.satoshi).toBe(5000);
          await expect(source.collectSatoshi({ address, targetAmount: 5001 })).rejects.toHaveProperty(
            'code',
            ErrorCodes.INSUFFICIENT_UTXO,
          );

          const { builder } = await createSendBtcBuilder({
            from: address,
            tos: [{ address, value: 3500 }],
            feeRate: 1,
            source,
          });
          expect(ids(builder.inputs.map((input) => input.utxo))).toEqual(expected);
          const psbt = builder.toPsbt();
          expect(psbt.txInputs.map((input) => Buffer.from(input.hash).reverse().toString('hex'))).toEqual([
            txidA,
            txidB,
          ]);
        } finally {
          spy.mockRestore();
        }
      });
    });
    it.each([
      ['in upper case', (txid: string) => txid.toUpperCase()],
      ['with the 0x prefix', (txid: string) => `0x${txid}`],
      ['with the 0X prefix', (txid: string) => `0X${txid.toUpperCase()}`],
      ['in lower case', (txid: string) => txid],
    ])(
      'excludeUtxos ignores the case and the 0x prefix of the txid, with a source returning it %s',
      async (_, form) => {
        const txid = 'ab'.repeat(32);
        const status = confirmedStatus;
        const spy = vi
          .spyOn(source.service, 'getBtcUtxos')
          .mockResolvedValue(
            [2000, 3000, 4000, 5000].map((value, vout) => ({ txid: form(txid), vout, value, status })),
          );
        try {
          const c = await source.collectSatoshi({
            address,
            targetAmount: 5000,
            excludeUtxos: [
              { txid, vout: 0 },
              { txid: `0x${txid}`, vout: 1 },
              { txid: `0x${txid.toUpperCase()}`, vout: 2 },
            ],
          });
          expect(c.utxos.map((utxo) => utxo.vout)).toEqual([3]);
        } finally {
          spy.mockRestore();
        }
      },
    );
  });
});
