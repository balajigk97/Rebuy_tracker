import { createHash } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { defineString } from 'firebase-functions/params';
import { CallableRequest, HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';

initializeApp();

const db = getFirestore();
const adminEmail = defineString('ADMIN_EMAIL');
const TEST_TABLE_ID = 'testing';

type SettlementTransaction = {
  from: string;
  to: string;
  amount: number;
};

function normalizedName(name: string): string {
  return name.trim().toLowerCase().replace(/\//g, '-').replace(/\s+/g, ' ');
}

function isValidPlayerKey(key: string): boolean {
  return key.length > 0 && key !== '.' && key !== '..';
}

function stableId(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function requireGoogleUser(request: CallableRequest) {
  const user = request.auth;
  const firebase = user?.token.firebase as { sign_in_provider?: string } | undefined;
  if (!user || firebase?.sign_in_provider !== 'google.com' || user.token.email_verified !== true) {
    throw new HttpsError('unauthenticated', 'Sign in with a verified Google account first.');
  }
  return user;
}

function requireAdmin(request: CallableRequest) {
  const user = request.auth;
  const allowedEmail = adminEmail.value().trim().toLowerCase();
  const email = String(user?.token.email ?? '').trim().toLowerCase();
  if (!user || !allowedEmail || email !== allowedEmail || user.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Only the configured admin can perform this action.');
  }
  return user;
}

function sessionKey(tableId: string, settlementId: string): string {
  return stableId(`${tableId}/${settlementId}`);
}

function settlementReference(tableId: string, settlementId: string) {
  return db.collection('tables').doc(tableId).collection('settlements').doc(settlementId);
}

async function writeLedgerSession(tableId: string, settlementId: string, data?: FirebaseFirestore.DocumentData) {
  if (tableId === TEST_TABLE_ID) return false;
  const key = sessionKey(tableId, settlementId);
  const sourceRef = settlementReference(tableId, settlementId);
  const ledgerRef = db.collection('ledgerSessions').doc(key);

  return db.runTransaction(async transaction => {
    const [existing, source] = await Promise.all([
      transaction.get(ledgerRef),
      data ? Promise.resolve(null) : transaction.get(sourceRef),
    ]);
    if (existing.exists) return false;
    if (!data && !source?.exists) {
      throw new HttpsError('not-found', 'The saved settlement no longer exists.');
    }

    const settlement = data ?? source?.data();
    const transactions = Array.isArray(settlement?.transactions)
      ? settlement.transactions as SettlementTransaction[]
      : [];
    const settledAt = settlement?.settledAt instanceof Timestamp ? settlement.settledAt : Timestamp.now();
    transaction.create(ledgerRef, {
      tableId,
      settlementId,
      settledAt,
      totalPot: Number(settlement?.totalPot ?? 0),
      players: Array.isArray(settlement?.players) ? settlement.players : [],
      transactionCount: transactions.length,
      importedAt: FieldValue.serverTimestamp(),
    });

    transactions.forEach((payment, index) => {
      if (typeof payment.from !== 'string' || typeof payment.to !== 'string') return;
      const fromKey = normalizedName(payment.from);
      const toKey = normalizedName(payment.to);
      if (!isValidPlayerKey(fromKey) || !isValidPlayerKey(toKey) || !Number.isFinite(payment.amount) || payment.amount <= 0) return;
      transaction.create(db.collection('ledgerPayments').doc(`${key}_${index}`), {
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
}

export const bootstrapAdmin = onCall(async request => {
  const user = requireAdmin(request);
  const currentUser = await getAuth().getUser(user.uid);
  await getAuth().setCustomUserClaims(user.uid, { ...currentUser.customClaims, admin: true });
  return { isAdmin: true };
});

export const requestPlayerLink = onCall(async request => {
  const user = requireGoogleUser(request);
  const data = request.data as { tableId?: string; playerId?: string };
  const tableId = String(data.tableId ?? '').trim();
  const playerId = String(data.playerId ?? '').trim();
  if (!tableId || !playerId) {
    throw new HttpsError('invalid-argument', 'Choose a valid table and player.');
  }

  const player = await db.collection('tables').doc(tableId).collection('players').doc(playerId).get();
  if (!player.exists) throw new HttpsError('not-found', 'That player is not on this table.');
  const name = String(player.get('name') ?? '');
  const nameKey = normalizedName(name);
  if (!isValidPlayerKey(nameKey)) {
    throw new HttpsError('invalid-argument', 'That player name is invalid.');
  }
  const [owner, existingAccount] = await Promise.all([
    db.collection('playerNameOwners').doc(nameKey).get(),
    db.collection('playerAccounts').doc(user.uid).get(),
  ]);
  if (owner.exists) {
    if (owner.get('uid') === user.uid) return { status: 'approved', name };
    throw new HttpsError('already-exists', 'That player name is already linked to another account.');
  }
  if (existingAccount.exists && existingAccount.get('nameKey') !== nameKey) {
    throw new HttpsError('already-exists', 'Your Google account is already linked to another player.');
  }

  const id = stableId(`${user.uid}/${tableId}/${playerId}`);
  const requestRef = db.collection('playerLinkRequests').doc(id);
  await requestRef.set({
    uid: user.uid,
    email: user.token.email,
    tableId,
    playerId,
    name,
    nameKey,
    status: 'pending',
    requestedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { status: 'pending', name, requestId: id };
});

export const listPlayerLinkRequests = onCall(async request => {
  requireAdmin(request);
  const snapshot = await db.collection('playerLinkRequests').where('status', '==', 'pending').get();
  return snapshot.docs.map(doc => ({
    id: doc.id,
    tableId: doc.get('tableId'),
    playerId: doc.get('playerId'),
    name: doc.get('name'),
    email: doc.get('email'),
    requestedAt: doc.get('requestedAt')?.toMillis?.() ?? null,
  }));
});

export const approvePlayerLink = onCall(async request => {
  requireAdmin(request);
  const data = request.data as { requestId?: string };
  const requestId = String(data.requestId ?? '');
  if (!requestId) throw new HttpsError('invalid-argument', 'A link request is required.');

  const requestRef = db.collection('playerLinkRequests').doc(requestId);
  await db.runTransaction(async transaction => {
    const claim = await transaction.get(requestRef);
    if (!claim.exists || claim.get('status') !== 'pending') {
      throw new HttpsError('not-found', 'This link request is no longer pending.');
    }
    const uid = String(claim.get('uid'));
    const nameKey = String(claim.get('nameKey'));
    const ownerRef = db.collection('playerNameOwners').doc(nameKey);
    const accountRef = db.collection('playerAccounts').doc(uid);
    const [owner, account] = await Promise.all([
      transaction.get(ownerRef),
      transaction.get(accountRef),
    ]);
    if (owner.exists && owner.get('uid') !== uid) {
      throw new HttpsError('already-exists', 'This player name is already linked.');
    }
    if (account.exists && account.get('nameKey') !== nameKey) {
      throw new HttpsError('already-exists', 'This Google account is already linked to another player.');
    }

    transaction.set(ownerRef, { uid, name: claim.get('name'), linkedAt: FieldValue.serverTimestamp() });
    transaction.set(accountRef, { uid, nameKey, name: claim.get('name'), email: claim.get('email') });
    transaction.update(requestRef, { status: 'approved', approvedAt: FieldValue.serverTimestamp() });
  });
  return { approved: true };
});

export const rejectPlayerLink = onCall(async request => {
  requireAdmin(request);
  const data = request.data as { requestId?: string };
  const requestId = String(data.requestId ?? '');
  if (!requestId) throw new HttpsError('invalid-argument', 'A link request is required.');
  const requestRef = db.collection('playerLinkRequests').doc(requestId);
  const claim = await requestRef.get();
  if (!claim.exists || claim.get('status') !== 'pending') {
    throw new HttpsError('not-found', 'This link request is no longer pending.');
  }
  await requestRef.update({ status: 'rejected', rejectedAt: FieldValue.serverTimestamp() });
  return { rejected: true };
});

export const listLegacySettlements = onCall(async request => {
  requireAdmin(request);
  const [settlements, ledgerSessions] = await Promise.all([
    db.collectionGroup('settlements').get(),
    db.collection('ledgerSessions').get(),
  ]);
  const imported = new Set(ledgerSessions.docs.map(doc => doc.id));
  return settlements.docs.flatMap(doc => {
    const tableId = doc.ref.parent.parent?.id;
    if (!tableId || tableId === TEST_TABLE_ID) return [];
    const key = sessionKey(tableId, doc.id);
    const data = doc.data();
    return [{
      key,
      tableId,
      settlementId: doc.id,
      settledAt: data.settledAt instanceof Timestamp ? data.settledAt.toMillis() : null,
      totalPot: Number(data.totalPot ?? 0),
      players: Array.isArray(data.players) ? data.players : [],
      transactionCount: Array.isArray(data.transactions) ? data.transactions.length : 0,
      imported: imported.has(key),
    }];
  }).sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0));
});

export const importLegacySettlements = onCall(async request => {
  requireAdmin(request);
  const data = request.data as { sessions?: Array<{ tableId?: string; settlementId?: string }> };
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  if (sessions.length > 100) throw new HttpsError('invalid-argument', 'Import at most 100 sessions at a time.');

  let importedCount = 0;
  for (const session of sessions) {
    const tableId = String(session.tableId ?? '');
    const settlementId = String(session.settlementId ?? '');
    if (!tableId || !settlementId || tableId === TEST_TABLE_ID) continue;
    if (await writeLedgerSession(tableId, settlementId)) importedCount++;
  }
  return { importedCount };
});

export const confirmLedgerPayment = onCall(async request => {
  const user = requireGoogleUser(request);
  const data = request.data as { paymentId?: string; confirmation?: 'paid' | 'received' };
  const paymentId = String(data.paymentId ?? '');
  const confirmation = data.confirmation;
  if (!paymentId || (confirmation !== 'paid' && confirmation !== 'received')) {
    throw new HttpsError('invalid-argument', 'Choose a payment and a valid confirmation.');
  }

  const paymentRef = db.collection('ledgerPayments').doc(paymentId);
  await db.runTransaction(async transaction => {
    const payment = await transaction.get(paymentRef);
    if (!payment.exists) throw new HttpsError('not-found', 'Payment was not found.');
    const nameKey = String(payment.get(confirmation === 'paid' ? 'fromKey' : 'toKey'));
    const owner = await transaction.get(db.collection('playerNameOwners').doc(nameKey));
    if (!owner.exists || owner.get('uid') !== user.uid) {
      throw new HttpsError('permission-denied', 'This payment is not assigned to your player account.');
    }

    const field = confirmation === 'paid' ? 'fromConfirmedAt' : 'toConfirmedAt';
    if (!payment.get(field)) transaction.update(paymentRef, { [field]: FieldValue.serverTimestamp() });
  });
  return { confirmed: true };
});

export const createLedgerForNewSettlement = onDocumentCreated(
  'tables/{tableId}/settlements/{settlementId}',
  async event => {
    const tableId = event.params.tableId;
    const settlementId = event.params.settlementId;
    if (!event.data || tableId === TEST_TABLE_ID) return;
    await writeLedgerSession(tableId, settlementId, event.data.data());
  }
);
