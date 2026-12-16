'use client';

import type { User } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';
import {
  BUYIN_VALUE,
  calculateSettlement,
  getSettlementTotals,
  isValidPlayerKey,
  normalizePlayerName,
  type Transaction,
} from './settlement';
import type { Player } from './types';

export const ADMIN_EMAIL = (
  process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'balajigk97@gmail.com'
)
  .trim()
  .toLowerCase();

export const TEST_TABLE_ID = 'testing';
const EXCLUDED_IMPORT_TABLES = new Set(['testing', 'test', 'test1234', 'testsignin']);

export type LegacySettlement = {
  key: string;
  tableId: string;
  settlementId: string;
  source: 'settlement' | 'table';
  settledAt: number | null;
  totalPot: number;
  players: { name: string }[];
  transactionCount: number;
  imported: boolean;
};

export type PlayerLinkRequest = {
  id: string;
  tableId: string;
  playerId: string;
  name: string;
  email: string;
  requestedAt: number | null;
};

export function isVerifiedGoogleUser(user: User | null): boolean {
  if (!user) return false;
  return (
    user.emailVerified === true &&
    user.providerData.some(provider => provider.providerId === 'google.com')
  );
}

export function isAdminGoogleUser(user: User | null): boolean {
  if (!isVerifiedGoogleUser(user)) return false;
  return (user?.email ?? '').trim().toLowerCase() === ADMIN_EMAIL;
}

// Pure-JS SHA-256 fallback for insecure HTTP contexts (e.g., LAN IP testing on phones)
function sha256Fallback(message: string): string {
  const utf8 = new TextEncoder().encode(message);
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + k[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return Array.from(h)
    .map(word => word.toString(16).padStart(8, '0'))
    .join('');
}

export async function sha256Hex(value: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const buffer = await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(value)
    );
    return Array.from(new Uint8Array(buffer))
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256Fallback(value);
}

export async function getLedgerSessionKey(
  tableId: string,
  settlementId: string
): Promise<string> {
  return sha256Hex(`${tableId}/${settlementId}`);
}

export async function getPlayerLinkRequestId(
  uid: string,
  tableId: string,
  playerId: string
): Promise<string> {
  const hash = await sha256Hex(`${tableId}/${playerId}`);
  return `${uid}__${hash}`;
}

export async function requestPlayerLinkDirect(
  firestore: Firestore,
  user: User,
  tableId: string,
  playerId: string,
  playerName: string,
  options?: { resubmitIfRejected?: boolean }
): Promise<{ status: 'approved' | 'pending' | 'rejected'; requestId?: string }> {
  if (!isVerifiedGoogleUser(user) || !user.email) {
    throw new Error('Sign in with a verified Google account first.');
  }
  const nameKey = normalizePlayerName(playerName);
  if (!isValidPlayerKey(nameKey)) {
    throw new Error('That player name is invalid.');
  }

  // 1. Check if this Google account is already linked
  const accountSnap = await getDoc(doc(firestore, 'playerAccounts', user.uid));
  if (accountSnap.exists()) {
    const linkedKey = String(accountSnap.data()?.nameKey ?? '');
    const linkedName = String(accountSnap.data()?.name ?? 'another player');
    if (linkedKey === nameKey) {
      return { status: 'approved' };
    }
    throw new Error(`Your Google account is already linked to ${linkedName}.`);
  }

  // 2. Check existing link request for this (uid, tableId, playerId)
  const requestId = await getPlayerLinkRequestId(user.uid, tableId, playerId);
  const requestRef = doc(firestore, 'playerLinkRequests', requestId);
  const existingRequest = await getDoc(requestRef);

  if (existingRequest.exists()) {
    const status = existingRequest.data()?.status;
    if (status === 'approved') return { status: 'approved', requestId };
    if (status === 'pending') return { status: 'pending', requestId };
    if (status === 'rejected') {
      if (!options?.resubmitIfRejected) {
        return { status: 'rejected', requestId };
      }
      try {
        await updateDoc(requestRef, {
          status: 'pending',
          requestedAt: serverTimestamp(),
          rejectedAt: null,
        });
        return { status: 'pending', requestId };
      } catch (err) {
        if (err instanceof FirebaseError && err.code === 'permission-denied') {
          throw new Error(
            'That player name is already linked to another Google account, or your request could not be resubmitted.'
          );
        }
        throw err;
      }
    }
  }

  // 3. Create new pending link request (enforced by Firestore Security Rules)
  try {
    await setDoc(requestRef, {
      uid: user.uid,
      email: user.email,
      tableId,
      playerId,
      name: playerName,
      nameKey,
      status: 'pending',
      requestedAt: serverTimestamp(),
    });
    return { status: 'pending', requestId };
  } catch (err) {
    if (err instanceof FirebaseError && err.code === 'permission-denied') {
      // Fallback: check if playerNameOwners already belongs to this user (legacy data)
      try {
        const ownerSnap = await getDoc(doc(firestore, 'playerNameOwners', nameKey));
        if (ownerSnap.exists() && ownerSnap.data()?.uid === user.uid) {
          return { status: 'approved' };
        }
      } catch {
        // Not owned by this user
      }
      throw new Error(
        'That player name is already linked to another Google account. Contact the dealer if this is a mistake.'
      );
    }
    throw err;
  }
}

export async function listPlayerLinkRequestsDirect(
  firestore: Firestore
): Promise<PlayerLinkRequest[]> {
  const snapshot = await getDocs(
    query(collection(firestore, 'playerLinkRequests'), where('status', '==', 'pending'))
  );
  return snapshot.docs
    .map(docSnap => {
      const data = docSnap.data();
      const requestedAt =
        data.requestedAt instanceof Timestamp ? data.requestedAt.toMillis() : null;
      return {
        id: docSnap.id,
        tableId: String(data.tableId ?? ''),
        playerId: String(data.playerId ?? ''),
        name: String(data.name ?? ''),
        email: String(data.email ?? ''),
        requestedAt,
      };
    })
    .sort((a, b) => (b.requestedAt ?? 0) - (a.requestedAt ?? 0));
}

export async function approvePlayerLinkDirect(
  firestore: Firestore,
  requestId: string
): Promise<void> {
  const requestRef = doc(firestore, 'playerLinkRequests', requestId);
  await runTransaction(firestore, async tx => {
    const claim = await tx.get(requestRef);
    if (!claim.exists() || claim.data()?.status !== 'pending') {
      throw new Error('This link request is no longer pending.');
    }
    const uid = String(claim.data()?.uid ?? '');
    const nameKey = String(claim.data()?.nameKey ?? '');
    const name = String(claim.data()?.name ?? '');
    const email = String(claim.data()?.email ?? '');
    if (!uid || !isValidPlayerKey(nameKey) || !name) {
      throw new Error('This link request has invalid player details.');
    }

    const ownerRef = doc(firestore, 'playerNameOwners', nameKey);
    const accountRef = doc(firestore, 'playerAccounts', uid);
    const [owner, account] = await Promise.all([tx.get(ownerRef), tx.get(accountRef)]);

    if (owner.exists() && owner.data()?.uid !== uid) {
      throw new Error('This player name is already linked to another account.');
    }
    if (account.exists() && account.data()?.nameKey !== nameKey) {
      throw new Error('This Google account is already linked to another player.');
    }

    tx.set(ownerRef, { uid, name, linkedAt: serverTimestamp() });
    tx.set(accountRef, { uid, nameKey, name, email, linkedAt: serverTimestamp() });
    tx.update(requestRef, { status: 'approved', approvedAt: serverTimestamp() });
  });
}

export async function rejectPlayerLinkDirect(
  firestore: Firestore,
  requestId: string
): Promise<void> {
  const requestRef = doc(firestore, 'playerLinkRequests', requestId);
  await runTransaction(firestore, async tx => {
    const claim = await tx.get(requestRef);
    if (!claim.exists() || claim.data()?.status !== 'pending') {
      throw new Error('This link request is no longer pending.');
    }
    tx.update(requestRef, { status: 'rejected', rejectedAt: serverTimestamp() });
  });
}

function extractPlayerKeys(players: unknown[]): string[] {
  const keys = new Set<string>();
  for (const player of players) {
    const name =
      player && typeof player === 'object' && 'name' in player
        ? String((player as { name?: unknown }).name ?? '')
        : '';
    const key = normalizePlayerName(name);
    if (isValidPlayerKey(key)) keys.add(key);
  }
  return [...keys];
}

export async function listLegacySettlementsDirect(
  firestore: Firestore
): Promise<LegacySettlement[]> {
  const [settlementsSnap, ledgerSessionsSnap, tablesSnap] = await Promise.all([
    getDocs(collectionGroup(firestore, 'settlements')),
    getDocs(collection(firestore, 'ledgerSessions')),
    getDocs(collection(firestore, 'tables')),
  ]);
  const importedKeys = new Set(ledgerSessionsSnap.docs.map(docSnap => docSnap.id));
  const tablesWithSettlements = new Set<string>();

  const settlementResults = await Promise.all(
    settlementsSnap.docs.map(async docSnap => {
      const tableId = docSnap.ref.parent.parent?.id;
      if (!tableId || EXCLUDED_IMPORT_TABLES.has(tableId)) return null;
      tablesWithSettlements.add(tableId);
      const key = await getLedgerSessionKey(tableId, docSnap.id);
      const data = docSnap.data();
      return {
        key,
        tableId,
        settlementId: docSnap.id,
        source: 'settlement' as const,
        settledAt: data.settledAt instanceof Timestamp ? data.settledAt.toMillis() : null,
        totalPot: Number(data.totalPot ?? 0),
        players: Array.isArray(data.players) ? data.players : [],
        transactionCount: Array.isArray(data.transactions) ? data.transactions.length : 0,
        imported: importedKeys.has(key),
      } satisfies LegacySettlement;
    })
  );

  const tableOnlyResults = await Promise.all(
    tablesSnap.docs.map(async tableDoc => {
      const tableId = tableDoc.id;
      if (EXCLUDED_IMPORT_TABLES.has(tableId) || tablesWithSettlements.has(tableId)) return null;
      const playersSnap = await getDocs(collection(firestore, 'tables', tableId, 'players'));
      const tablePlayers: Player[] = playersSnap.docs.map(d => ({
        id: d.id,
        ...(d.data() as Omit<Player, 'id'>),
      }));
      if (tablePlayers.length === 0) return null;
      const totals = getSettlementTotals(tablePlayers);
      if (!totals.isBalanced) return null;

      const calc = calculateSettlement(tablePlayers);
      const settlementId = 'initial';
      const key = await getLedgerSessionKey(tableId, settlementId);
      const tableData = tableDoc.data();
      const ts =
        tableData.settledAt instanceof Timestamp
          ? tableData.settledAt
          : tableData.lastActive instanceof Timestamp
          ? tableData.lastActive
          : null;

      return {
        key,
        tableId,
        settlementId,
        source: 'table' as const,
        settledAt: ts ? ts.toMillis() : null,
        totalPot: totals.totalBuyIns * BUYIN_VALUE,
        players: tablePlayers.map(p => ({ name: p.name })),
        transactionCount: calc.transactions.length,
        imported: importedKeys.has(key),
      } satisfies LegacySettlement;
    })
  );

  return [...settlementResults, ...tableOnlyResults]
    .filter((item): item is LegacySettlement => item !== null)
    .sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0));
}

export async function addLedgerEntriesToBatch(
  firestore: Firestore,
  batch: WriteBatch,
  params: {
    tableId: string;
    settlementId: string;
    settledAt: Timestamp;
    totalPot: number;
    players: unknown[];
    transactions: Transaction[];
  }
): Promise<boolean> {
  if (params.tableId === TEST_TABLE_ID) return false;
  const key = await getLedgerSessionKey(params.tableId, params.settlementId);
  const ledgerRef = doc(firestore, 'ledgerSessions', key);
  const playersList = Array.isArray(params.players) ? params.players : [];

  batch.set(ledgerRef, {
    tableId: params.tableId,
    settlementId: params.settlementId,
    settledAt: params.settledAt,
    totalPot: Number(params.totalPot ?? 0),
    players: playersList,
    playerKeys: extractPlayerKeys(playersList),
    transactionCount: params.transactions.length,
    importedAt: serverTimestamp(),
  });

  params.transactions.forEach((payment, index) => {
    if (typeof payment.from !== 'string' || typeof payment.to !== 'string') return;
    const fromKey = normalizePlayerName(payment.from);
    const toKey = normalizePlayerName(payment.to);
    if (
      !isValidPlayerKey(fromKey) ||
      !isValidPlayerKey(toKey) ||
      !Number.isFinite(payment.amount) ||
      payment.amount <= 0
    ) {
      return;
    }
    batch.set(doc(firestore, 'ledgerPayments', `${key}_${index}`), {
      sessionKey: key,
      tableId: params.tableId,
      settlementId: params.settlementId,
      settledAt: params.settledAt,
      from: payment.from,
      to: payment.to,
      fromKey,
      toKey,
      amount: Number(payment.amount.toFixed(2)),
      fromConfirmedAt: null,
      toConfirmedAt: null,
    });
  });

  return true;
}

export async function importLegacySettlementsDirect(
  firestore: Firestore,
  sessions: Array<{ tableId: string; settlementId: string; source?: 'settlement' | 'table' }>
): Promise<{ importedCount: number }> {
  let importedCount = 0;

  for (const session of sessions) {
    const tableId = session.tableId.trim();
    const settlementId = session.settlementId.trim();
    if (!tableId || !settlementId || EXCLUDED_IMPORT_TABLES.has(tableId)) continue;

    const key = await getLedgerSessionKey(tableId, settlementId);
    const ledgerRef = doc(firestore, 'ledgerSessions', key);

    if (session.source === 'table') {
      const [existingLedger, tableSnap, playersSnap] = await Promise.all([
        getDoc(ledgerRef),
        getDoc(doc(firestore, 'tables', tableId)),
        getDocs(collection(firestore, 'tables', tableId, 'players')),
      ]);
      if (existingLedger.exists() || !tableSnap.exists()) continue;

      const tablePlayers: Player[] = playersSnap.docs.map(d => ({
        id: d.id,
        ...(d.data() as Omit<Player, 'id'>),
      }));
      const totals = getSettlementTotals(tablePlayers);
      if (tablePlayers.length === 0 || !totals.isBalanced) continue;

      const result = calculateSettlement(tablePlayers);
      const tableData = tableSnap.data();
      const settledAt =
        tableData.settledAt instanceof Timestamp
          ? tableData.settledAt
          : tableData.lastActive instanceof Timestamp
          ? tableData.lastActive
          : Timestamp.now();

      const snapshotPlayers = tablePlayers.map((p, index) => ({
        name: p.name,
        buyIns: p.rebuyTimestamps?.length ?? 0,
        blackCoins: p.blackCoins,
        balance: result.playerBreakdowns[index].balance,
        isHost: p.isHost,
      }));
      const snapshotTransactions = result.transactions.map(tx => ({
        from: tx.from,
        to: tx.to,
        amount: tx.amount,
      }));
      const totalPot = totals.totalBuyIns * BUYIN_VALUE;

      const batch = writeBatch(firestore);
      const settlementRef = doc(firestore, 'tables', tableId, 'settlements', settlementId);
      batch.set(settlementRef, {
        settledAt,
        players: snapshotPlayers,
        transactions: snapshotTransactions,
        totalPot,
      });
      batch.update(doc(firestore, 'tables', tableId), {
        isSettled: true,
        settledAt,
        lastSettlementId: settlementId,
      });
      await addLedgerEntriesToBatch(firestore, batch, {
        tableId,
        settlementId,
        settledAt,
        totalPot,
        players: snapshotPlayers,
        transactions: snapshotTransactions,
      });
      await batch.commit();
      importedCount++;
      continue;
    }

    const sourceRef = doc(firestore, 'tables', tableId, 'settlements', settlementId);

    const didImport = await runTransaction(firestore, async tx => {
      const [existing, source] = await Promise.all([tx.get(ledgerRef), tx.get(sourceRef)]);
      if (existing.exists()) return false;
      if (!source.exists()) {
        throw new Error('A selected settlement no longer exists.');
      }

      const settlement = source.data();
      const transactions: Transaction[] = Array.isArray(settlement?.transactions)
        ? settlement.transactions
        : [];
      const playersList = Array.isArray(settlement?.players) ? settlement.players : [];
      const settledAt =
        settlement?.settledAt instanceof Timestamp ? settlement.settledAt : Timestamp.now();

      tx.set(ledgerRef, {
        tableId,
        settlementId,
        settledAt,
        totalPot: Number(settlement?.totalPot ?? 0),
        players: playersList,
        playerKeys: extractPlayerKeys(playersList),
        transactionCount: transactions.length,
        importedAt: serverTimestamp(),
      });

      transactions.forEach((payment, index) => {
        if (typeof payment.from !== 'string' || typeof payment.to !== 'string') return;
        const fromKey = normalizePlayerName(payment.from);
        const toKey = normalizePlayerName(payment.to);
        if (
          !isValidPlayerKey(fromKey) ||
          !isValidPlayerKey(toKey) ||
          !Number.isFinite(payment.amount) ||
          payment.amount <= 0
        ) {
          return;
        }
        tx.set(doc(firestore, 'ledgerPayments', `${key}_${index}`), {
          sessionKey: key,
          tableId,
          settlementId,
          settledAt,
          from: payment.from,
          to: payment.to,
          fromKey,
          toKey,
          amount: Number(payment.amount.toFixed(2)),
          fromConfirmedAt: null,
          toConfirmedAt: null,
        });
      });

      return true;
    });

    if (didImport) importedCount++;
  }

  return { importedCount };
}

export async function confirmLedgerPaymentDirect(
  firestore: Firestore,
  paymentId: string,
  confirmation: 'paid' | 'received'
): Promise<void> {
  const paymentRef = doc(firestore, 'ledgerPayments', paymentId);
  const field = confirmation === 'paid' ? 'fromConfirmedAt' : 'toConfirmedAt';
  await updateDoc(paymentRef, { [field]: serverTimestamp() });
}
