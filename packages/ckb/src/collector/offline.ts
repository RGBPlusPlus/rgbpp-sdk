import { IndexerCell } from '../types/collector';
import { Collector } from './index';
import { deduplicateCells, isScriptEqual } from '../utils/ckb-tx';
import { encodeOutPointKey } from '../utils/id';
import { Hex } from '../types';

/**
 * A collector that answers from the cells it is given, without network requests.
 *
 * For RGB++ transactions, provide ALL the live cells of each RGB++ lock (BTC UTXO), not only the cells of the
 * target type: the BTC transaction spends the whole UTXO, so the builders must see every cell bound to it,
 * either to re-create it or to reject the transaction. A cell that is not provided cannot be protected, and
 * stays bound to the spent UTXO. With an online collector, query them with `{ lock, isDataMustBeEmpty: false }`.
 */
export class OfflineCollector extends Collector {
  private cells: IndexerCell[];
  // Map<normalized out point key, cell>, so a cell is found by any equivalent form of its out point
  private cellByOutPoint: Map<string, IndexerCell>;

  constructor(cells: IndexerCell[]) {
    super({ ckbNodeUrl: '', ckbIndexerUrl: '' });
    // The same cell given twice (e.g. merged from overlapping queries) must not be collected twice
    this.cells = deduplicateCells(cells);
    this.cellByOutPoint = new Map(this.cells.map((cell) => [encodeOutPointKey(cell.outPoint), cell]));
  }

  getCkb(): never {
    throw new Error('OfflineCollector does not have a CKB instance');
  }

  async getCells({
    lock,
    type,
    isDataMustBeEmpty = true,
    outputCapacityRange,
  }: {
    lock?: CKBComponents.Script;
    type?: CKBComponents.Script;
    isDataMustBeEmpty?: boolean;
    outputCapacityRange?: Hex[];
  }): Promise<IndexerCell[]> {
    let cells: IndexerCell[] = [];

    if (lock) {
      cells = this.cells.filter((cell) => {
        if (type) {
          return isScriptEqual(cell.output.lock, lock) && cell.output.type && isScriptEqual(cell.output.type, type);
        }
        return isScriptEqual(cell.output.lock, lock);
      });
    } else if (type) {
      cells = this.cells.filter((cell) => {
        if (!cell.output.type) {
          return false;
        }
        return isScriptEqual(cell.output.type, type);
      });
    }

    if (isDataMustBeEmpty && !type) {
      cells = cells.filter((cell) => cell.outputData === '0x' || cell.outputData === '');
    }

    if (outputCapacityRange) {
      if (outputCapacityRange.length === 2) {
        cells = cells.filter((cell) => {
          const capacity = BigInt(cell.output.capacity);
          return capacity >= BigInt(outputCapacityRange[0]) && capacity < BigInt(outputCapacityRange[1]);
        });
      } else {
        throw new Error('Invalid output capacity range');
      }
    }

    return cells.map((cell) => ({
      blockNumber: cell.blockNumber,
      outPoint: cell.outPoint,
      output: cell.output,
      outputData: cell.outputData,
      txIndex: cell.txIndex,
    }));
  }

  // https://github.com/nervosnetwork/ckb/blob/master/rpc/README.md#method-get_live_cell
  async getLiveCell(outPoint: CKBComponents.OutPoint, withData = true): Promise<CKBComponents.LiveCell> {
    const cell = this.cellByOutPoint.get(encodeOutPointKey(outPoint));
    if (!cell) {
      throw new Error(
        `Cell corresponding to the outPoint: {txHash: ${outPoint.txHash}, index: ${outPoint.index}} not found`,
      );
    }

    return {
      output: cell.output,
      data: withData
        ? {
            content: cell.outputData,
            hash: '', // not used, leave it empty for now
          }
        : undefined,
    };
  }

  async getLiveCells(outPoints: CKBComponents.OutPoint[], withData = false): Promise<CKBComponents.LiveCell[]> {
    return Promise.all(outPoints.map((outPoint) => this.getLiveCell(outPoint, withData)));
  }
}
