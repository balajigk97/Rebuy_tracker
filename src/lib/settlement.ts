
import type { Player } from './types';

export const HOST_FEE = 2.5;
export const BUYIN_VALUE = 5;

export function normalizePlayerName(name: string): string {
  return name.trim().toLowerCase().replace(/\//g, '-').replace(/\s+/g, ' ');
}

export function isValidPlayerKey(key: string): boolean {
  return key.length > 0 && key !== '.' && key !== '..';
}

export interface Balance {
  name: string;
  amount: number;
}

export interface Transaction {
  from: string;
  to: string;
  amount: number;
}

export interface PlayerBreakdown {
  name: string;
  buyIns: number;
  blackCoins: number;
  delta: number;
  balance: number;
  isHost: boolean;
}

export interface SettlementResult {
  transactions: Transaction[];
  hostName: string | null;
  hostFeePerPlayer: number;
  totalHostFee: number;
  playerBreakdowns: PlayerBreakdown[];
}

export function getSettlementTotals(players: readonly Player[]) {
  const totalBuyIns = players.reduce((total, player) => total + (player.rebuyTimestamps?.length ?? 0), 0);
  const totalBlackCoins = players.reduce((total, player) => total + (player.blackCoins ?? 0), 0);

  return {
    totalBuyIns,
    totalBlackCoins,
    isBalanced: totalBuyIns > 0 && Math.abs(totalBuyIns - totalBlackCoins) < 0.01,
  };
}

export function calculateSettlement(players: Player[]): SettlementResult {
  const empty: SettlementResult = { transactions: [], hostName: null, hostFeePerPlayer: 0, totalHostFee: 0, playerBreakdowns: [] };
  if (!players || players.length === 0) {
    return empty;
  }

  const host = players.find(p => p.isHost);
  const nonHostCount = host ? players.length - 1 : 0;
  const totalHostFee = host ? nonHostCount * HOST_FEE : 0;

  const playerBreakdowns: PlayerBreakdown[] = players.map(player => {
    const buyIns = player.rebuyTimestamps?.length ?? 0;
    const blackCoins = player.blackCoins;
    const delta = blackCoins - buyIns;
    let balance = delta * BUYIN_VALUE;
    if (host) {
      if (player.isHost) {
        balance += totalHostFee;
      } else {
        balance -= HOST_FEE;
      }
    }
    return { name: player.name, buyIns, blackCoins, delta, balance: parseFloat(balance.toFixed(2)), isHost: player.isHost };
  });

  const balances: Balance[] = playerBreakdowns.map(({ name, balance }) => ({ name, amount: balance }));

  const debtors = balances
    .filter(p => p.amount < 0)
    .map(p => ({ ...p, amount: -p.amount }))
    .sort((a, b) => b.amount - a.amount);

  const creditors = balances
    .filter(p => p.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const transactions: Transaction[] = [];

  let i = 0;
  let j = 0;

  while (i < creditors.length && j < debtors.length) {
    const creditor = creditors[i];
    const debtor = debtors[j];
    const amountToSettle = Math.min(creditor.amount, debtor.amount);

    if (amountToSettle > 0) {
      transactions.push({
        from: debtor.name,
        to: creditor.name,
        amount: parseFloat(amountToSettle.toFixed(2)),
      });

      creditor.amount -= amountToSettle;
      debtor.amount -= amountToSettle;
    }

    if (Math.abs(creditor.amount) < 0.001) {
      i++;
    }

    if (Math.abs(debtor.amount) < 0.001) {
      j++;
    }
  }

  return {
    transactions,
    hostName: host?.name ?? null,
    hostFeePerPlayer: host ? HOST_FEE : 0,
    totalHostFee,
    playerBreakdowns,
  };
}
