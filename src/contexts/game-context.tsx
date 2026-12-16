'use client';

import React, {
    createContext,
    useContext,
    useMemo,
    useCallback,
    useEffect,
    useRef,
} from 'react';
import {
    collection,
    doc,
    Timestamp,
    arrayUnion,
    writeBatch,
    query,
    setDoc,
    updateDoc,
    deleteDoc,
    deleteField,
    increment,
    type FieldValue,
    orderBy,
    where,
    CollectionReference,
    getDoc,
    getDocs,
} from 'firebase/firestore';
import {
    useFirebase,
    useCollection,
    initiateAnonymousSignIn,
} from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import type { Player, Table, SettlementSnapshot } from '@/lib/types';
import { calculateSettlement, getSettlementTotals, BUYIN_VALUE, normalizePlayerName, isValidPlayerKey } from '@/lib/settlement';
import { addLedgerEntriesToBatch } from '@/lib/ledger';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError } from '@/firebase/errors';

export interface GameContextType {
    players: Player[];
    isLoading: boolean;
    isReady: boolean;
    tableInfo: Table | null;
    settlements: SettlementSnapshot[];
    createPlayer: (name: string) => Promise<void>;
    deletePlayer: (id: string) => Promise<void>;
    deleteAllPlayers: () => Promise<void>;
    addRebuy: (id: string) => Promise<void>;
    removeRebuy: (id: string) => Promise<void>;
    updateBlackCoins: (id: string, count: number) => Promise<void>;
    requestRebuy: (id: string) => Promise<void>;
    approveRebuy: (id: string) => Promise<void>;
    deleteTable: () => Promise<boolean>;
    setHost: (id: string) => Promise<void>;
    saveSettlement: () => Promise<boolean>;
    isSavingSettlement: boolean;
    updateTableInfo: (data: Partial<Pick<Table, 'displayName' | 'pin'>>) => Promise<void>;
    loadSettlements: () => Promise<void>;
    setTableLocked: (locked: boolean) => Promise<void>;
}

export const GameContext = createContext<GameContextType | undefined>(undefined);

interface GameProviderProps {
    children: React.ReactNode;
    tableId?: string;
}

export function GameProvider({ children, tableId }: GameProviderProps) {
    const { firestore, auth, user, isUserLoading: isAuthLoading } = useFirebase();
    const { toast } = useToast();
    const didInitAuth = useRef(false);
    const prevPendingRef = useRef<Set<string>>(new Set());
    const hasInitializedPendingRef = useRef(false);
    const playersRef = useRef<Player[]>([]);
    const pendingCoinUpdatesRef = useRef<Set<Promise<void>>>(new Set());
    const loadedSettlementsTableIdRef = useRef<string | null>(null);
    const savingSettlementRef = useRef(false);
    const [isSavingSettlement, setIsSavingSettlement] = React.useState(false);

    useEffect(() => {
        if (didInitAuth.current) return;
        if (auth && firestore && !user && !isAuthLoading) {
            didInitAuth.current = true;
            initiateAnonymousSignIn(auth);
        }
    }, [auth, firestore, user, isAuthLoading]);

    useEffect(() => {
        if (!firestore || !tableId || !user) return;
        const registerTable = async () => {
            try {
                const tableRef = doc(firestore, 'tables', tableId);
                await setDoc(tableRef, {
                    id: tableId,
                    lastActive: Timestamp.now()
                }, { merge: true });
            } catch (err) {
                console.error("Error registering table:", err);
            }
        };
        registerTable();
    }, [firestore, tableId, user]);

    const [settlements, setSettlements] = React.useState<SettlementSnapshot[]>([]);
    const tableInfoRef = useRef<Table | null>(null);

    const loadSettlements = useCallback(async () => {
        if (!firestore || !tableId || !user || loadedSettlementsTableIdRef.current === tableId) return;
        try {
            const settlementsRef = collection(firestore, 'tables', tableId, 'settlements');
            const q = query(settlementsRef, orderBy('settledAt', 'desc'));
            const snapshot = await getDocs(q);
            const data = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as SettlementSnapshot[];
            setSettlements(data);
            loadedSettlementsTableIdRef.current = tableId;
        } catch (err) {
            console.error('Error loading settlements:', err);
        }
    }, [firestore, tableId, user]);

    const [tableInfo, setTableInfo] = React.useState<Table | null>(null);
    const fetchedTableIdRef = useRef<string | null>(null);

    useEffect(() => {
        tableInfoRef.current = tableInfo;
    }, [tableInfo]);

    useEffect(() => {
        setTableInfo(null);
        setSettlements([]);
        fetchedTableIdRef.current = null;
        loadedSettlementsTableIdRef.current = null;
        hasInitializedPendingRef.current = false;
        prevPendingRef.current = new Set();
    }, [tableId]);

    useEffect(() => {
        if (!firestore || !tableId || !user || fetchedTableIdRef.current === tableId) return;
        fetchedTableIdRef.current = tableId;
        const fetchTableInfo = async () => {
            try {
                const snap = await getDoc(doc(firestore, 'tables', tableId));
                if (snap.exists()) {
                    setTableInfo({ id: snap.id, ...snap.data() } as Table);
                }
            } catch {}
        };
        fetchTableInfo();
    }, [firestore, tableId, user]);

    const playersColRef = useMemo(() => {
        if (!firestore || !user) return null;
        if (tableId) {
            return collection(
                firestore,
                'tables',
                tableId,
                'players'
            ) as CollectionReference<Omit<Player, 'id'>>;
        }
        return collection(
            firestore,
            'players'
        ) as CollectionReference<Omit<Player, 'id'>>;
    }, [firestore, user, tableId]);

    const { data: players = [], isLoading: isPlayersLoading } =
        useCollection<Player>(playersColRef);

    useEffect(() => {
        playersRef.current = players || [];
    }, [players]);

    // #8: Rebuy notification
    useEffect(() => {
        if (isPlayersLoading || !players) return;
        const currentPending = new Set(
            players.filter(p => p.hasPendingRebuyRequest).map(p => p.id)
        );
        if (!hasInitializedPendingRef.current) {
            hasInitializedPendingRef.current = true;
            prevPendingRef.current = currentPending;
            return;
        }
        const prev = prevPendingRef.current;
        const newRequests = [...currentPending].filter(id => !prev.has(id));

        if (newRequests.length > 0) {
            const names = newRequests.map(id => players.find(p => p.id === id)?.name).filter(Boolean);
            if (names.length > 0) {
                if ('Notification' in window && Notification.permission === 'granted') {
                    new Notification('Rebuy Request', {
                        body: `${names.join(', ')} requested a rebuy`,
                        icon: '/favicon.ico',
                    });
                }
                try {
                    if ('vibrate' in navigator) navigator.vibrate([200, 100, 200]);
                } catch {}
            }
        }
        prevPendingRef.current = currentPending;
    }, [players, isPlayersLoading]);

    const createPlayer = useCallback(
        async (name: string) => {
            if (!firestore || !playersColRef || !name) return;

            if (tableInfoRef.current?.isSettled) {
                toast({ title: 'Game Settled', description: 'This game has been settled. New players cannot join.', variant: 'destructive' });
                return;
            }

            const trimmedName = name.trim();
            const normalized = normalizePlayerName(trimmedName);
            if (!isValidPlayerKey(normalized)) {
                toast({ title: 'Invalid Player Name', description: 'Please enter a valid player name.', variant: 'destructive' });
                return;
            }

            if (playersRef.current.some(p => p.id === normalized)) return;

            try {
                const playerRef = doc(playersColRef, normalized);

                const playerDoc = await getDoc(playerRef);
                if (playerDoc.exists()) return;

                const now = Timestamp.now();
                const newPlayer: Omit<Player, 'id'> = {
                    name: trimmedName,
                    rebuyTimestamps: [now],
                    blackCoins: 0,
                    createdAt: now,
                    hasPendingRebuyRequest: false,
                    isHost: false,
                };

                await setDoc(playerRef, newPlayer, { merge: false });
                toast({ title: 'Player Added', description: `${trimmedName} has joined the game.` });
            } catch (err) {
                console.error('Error creating player:', err);
                errorEmitter.emit('permission-error', new FirestorePermissionError({
                    path: `players/${normalized}`,
                    operation: 'create',
                    requestResourceData: { name: trimmedName },
                }));
            }
        },
        [firestore, playersColRef, toast]
    );

    const deletePlayer = useCallback(
        async (id: string) => {
            if (!firestore || !playersColRef) return;
            try {
                const player = playersRef.current.find(p => p.id === id);
                await deleteDoc(doc(playersColRef, id));
                if (player) {
                    toast({ title: 'Player Removed', description: `${player.name} has been removed from the game.` });
                }
            } catch (err) {
                console.error('Error deleting player:', err);
                errorEmitter.emit('permission-error', new FirestorePermissionError({
                    path: doc(playersColRef, id).path,
                    operation: 'delete',
                }));
            }
        },
        [firestore, playersColRef, toast]
    );

    const savePlayerStats = useCallback(async (currentPlayers: Player[]) => {
        if (!firestore || currentPlayers.length === 0) return;
        try {
            const batch = writeBatch(firestore);
            const playerBreakdowns = calculateSettlement(currentPlayers).playerBreakdowns;
            for (const [index, player] of currentPlayers.entries()) {
                const buyIns = player.rebuyTimestamps?.length ?? 0;
                const profit = playerBreakdowns[index].balance;
                const statsKey = normalizePlayerName(player.name);
                if (!isValidPlayerKey(statsKey)) continue;
                const statsRef = doc(firestore, 'playerStats', statsKey);
                batch.set(statsRef, {
                    name: player.name,
                    gamesPlayed: increment(1),
                    totalBuyIns: increment(buyIns),
                    totalProfit: increment(profit),
                    lastPlayed: Timestamp.now(),
                }, { merge: true });
            }
            await batch.commit();
        } catch (err) {
            console.error('Error saving player stats:', err);
        }
    }, [firestore]);

    const deleteAllPlayers = useCallback(async () => {
        if (!firestore || !playersColRef) return;
        try {
            await Promise.all([...pendingCoinUpdatesRef.current]);
            const snapshot = await getDocs(query(playersColRef));
            const currentPlayers: Player[] = snapshot.docs.map(playerDoc => ({
                id: playerDoc.id,
                ...playerDoc.data(),
            }));
            if (currentPlayers.length === 0) {
                toast({ title: 'No Players to Remove', description: 'The game is already empty.' });
                return;
            }
            await savePlayerStats(currentPlayers);
            const batch = writeBatch(firestore);
            snapshot.docs.forEach(pDoc => batch.delete(pDoc.ref));
            await batch.commit();

            if (tableId) {
                try {
                    const tableRef = doc(firestore, 'tables', tableId);
                    await updateDoc(tableRef, { isSettled: false, lastSettlementId: null });
                    setTableInfo(prev => prev ? { ...prev, isSettled: false, lastSettlementId: null } : prev);
                } catch {}
            }

            toast({ title: 'Game Reset', description: 'All players have been removed. Stats saved to Hall of Fame.', variant: 'destructive' });
        } catch (err) {
            console.error('Error deleting all players:', err);
            errorEmitter.emit('permission-error', new FirestorePermissionError({ path: playersColRef.path, operation: 'list' }));
        }
    }, [firestore, playersColRef, tableId, toast, savePlayerStats]);

    const updatePlayerDoc = useCallback(async (id: string, updateData: any, operationName: string) => {
        if (!firestore || !playersColRef) return;
        const playerRef = doc(playersColRef, id);
        try {
            await updateDoc(playerRef, updateData);
        } catch (err) {
            console.error(`Error during ${operationName}:`, err);
            errorEmitter.emit('permission-error', new FirestorePermissionError({
                path: playerRef.path,
                operation: 'update',
                requestResourceData: updateData
            }));
        }
    }, [firestore, playersColRef]);

    const addRebuy = useCallback(async (id: string) => {
        const player = playersRef.current.find(p => p.id === id);
        await updatePlayerDoc(id, { rebuyTimestamps: arrayUnion(Timestamp.now()) }, 'addRebuy');
        if (player) {
            toast({ title: 'Rebuy Confirmed', description: `A rebuy was added for ${player.name}.` });
        }
    }, [updatePlayerDoc, toast]);

    const removeRebuy = useCallback(async (id: string) => {
        const player = playersRef.current.find(p => p.id === id);
        if (!player || player.rebuyTimestamps.length <= 1) return;
        const updatedTimestamps = [...player.rebuyTimestamps].sort((a, b) => a.toMillis() - b.toMillis()).slice(0, -1);
        await updatePlayerDoc(id, { rebuyTimestamps: updatedTimestamps }, 'removeRebuy');
        toast({ title: 'Last Buy-in Removed', description: `The last buy-in for ${player.name} has been removed.`, variant: 'destructive' });
    }, [updatePlayerDoc, toast]);

    const updateBlackCoins = useCallback((id: string, count: number) => {
        if (isNaN(count) || count < 0) return Promise.resolve();
        const rounded = parseFloat(count.toFixed(2));
        const update = updatePlayerDoc(id, { blackCoins: rounded }, 'updateBlackCoins');
        pendingCoinUpdatesRef.current.add(update);
        void update.then(
            () => pendingCoinUpdatesRef.current.delete(update),
            () => pendingCoinUpdatesRef.current.delete(update)
        );
        return update;
    }, [updatePlayerDoc]);

    const requestRebuy = useCallback(async (id: string) => {
        await updatePlayerDoc(id, { hasPendingRebuyRequest: true }, 'requestRebuy');
        toast({ title: 'Request Sent', description: 'Your rebuy request has been sent to the dealer for approval.' });
    }, [updatePlayerDoc, toast]);

    const approveRebuy = useCallback(async (id: string) => {
        const player = playersRef.current.find(p => p.id === id);
        await updatePlayerDoc(id, {
            rebuyTimestamps: arrayUnion(Timestamp.now()),
            hasPendingRebuyRequest: false,
        }, 'approveRebuy');
        if (player) {
            toast({ title: 'Rebuy Approved', description: `Rebuy for ${player.name} has been approved.` });
        }
    }, [updatePlayerDoc, toast]);

    const setHost = useCallback(async (id: string) => {
        if (!firestore || !playersColRef) return;
        const batch = writeBatch(firestore);
        const currentPlayers = playersRef.current;
        for (const player of currentPlayers) {
            const ref = doc(playersColRef, player.id);
            batch.update(ref, { isHost: player.id === id });
        }
        try {
            await batch.commit();
            const player = currentPlayers.find(p => p.id === id);
            if (player) {
                toast({ title: 'Host Updated', description: `${player.name} is now the host.` });
            }
        } catch (err) {
            console.error('Error setting host:', err);
            errorEmitter.emit('permission-error', new FirestorePermissionError({
                path: playersColRef.path,
                operation: 'update',
            }));
        }
    }, [firestore, playersColRef, toast]);

    const saveSettlement = useCallback(async () => {
        if (!firestore || !tableId || !playersColRef || savingSettlementRef.current) return false;
        savingSettlementRef.current = true;
        setIsSavingSettlement(true);
        try {
            await Promise.all([...pendingCoinUpdatesRef.current]);
            const tableRef = doc(firestore, 'tables', tableId);
            const [playerSnapshot, tableSnap] = await Promise.all([
                getDocs(query(playersColRef)),
                getDoc(tableRef),
            ]);
            if (tableSnap.exists() && tableSnap.data()?.lastSettlementId) {
                toast({
                    title: 'Already Settled',
                    description: 'A settlement snapshot has already been saved for this game. Reset the game before settling a new one.',
                });
                return false;
            }
            const currentPlayers: Player[] = playerSnapshot.docs.map(playerDoc => ({
                id: playerDoc.id,
                ...playerDoc.data(),
            }));
            if (currentPlayers.length === 0) return false;

            const totals = getSettlementTotals(currentPlayers);
            if (!totals.isBalanced) {
                toast({
                    title: 'Totals Do Not Match',
                    description: `Buy-ins total ${totals.totalBuyIns}, but players have ${totals.totalBlackCoins} black coins. Update the standings before saving.`,
                    variant: 'destructive',
                });
                return false;
            }

            const result = calculateSettlement(currentPlayers);
            const now = Timestamp.now();
            const thirtyDays = 30 * 24 * 60 * 60 * 1000;
            const expireAt = Timestamp.fromMillis(now.toMillis() + thirtyDays);

            const snapshotData = {
                settledAt: now,
                expireAt,
                players: currentPlayers.map((p, index) => ({
                    name: p.name,
                    buyIns: p.rebuyTimestamps?.length ?? 0,
                    blackCoins: p.blackCoins,
                    balance: result.playerBreakdowns[index].balance,
                    isHost: p.isHost,
                })),
                transactions: result.transactions.map(tx => ({
                    from: tx.from,
                    to: tx.to,
                    amount: tx.amount,
                })),
                totalPot: totals.totalBuyIns * BUYIN_VALUE,
            };

            const settlementRef = doc(collection(firestore, 'tables', tableId, 'settlements'));
            const batch = writeBatch(firestore);
            batch.set(settlementRef, snapshotData);
            batch.update(tableRef, { isSettled: true, settledAt: now, expireAt, lastSettlementId: settlementRef.id });
            await addLedgerEntriesToBatch(firestore, batch, {
                tableId,
                settlementId: settlementRef.id,
                settledAt: now,
                totalPot: snapshotData.totalPot,
                players: snapshotData.players,
                transactions: snapshotData.transactions,
            });
            await batch.commit();
            setTableInfo(prev => prev ? { ...prev, isSettled: true, settledAt: now, expireAt, lastSettlementId: settlementRef.id } : prev);

            const newSnapshot: SettlementSnapshot = { id: settlementRef.id, ...snapshotData };
            setSettlements(prev => [newSnapshot, ...prev].slice(0, 20));

            toast({ title: 'Game Settled', description: 'Settlement saved. Players can view results for 30 days. New players are locked out.' });
            return true;
        } catch (err) {
            console.error('Error saving settlement:', err);
            toast({ title: 'Settlement Failed', description: 'The final standings could not be saved. Please try again.', variant: 'destructive' });
            return false;
        } finally {
            savingSettlementRef.current = false;
            setIsSavingSettlement(false);
        }
    }, [firestore, tableId, playersColRef, toast]);

    const updateTableInfo = useCallback(async (data: Partial<Pick<Table, 'displayName' | 'pin'>>) => {
        if (!firestore || !tableId) return;
        try {
            const tableRef = doc(firestore, 'tables', tableId);
            const payload: Record<string, string | FieldValue> = {};
            if ('displayName' in data) {
                payload.displayName = data.displayName ? data.displayName : deleteField();
            }
            if ('pin' in data) {
                payload.pin = data.pin ? data.pin : deleteField();
            }
            await updateDoc(tableRef, payload);
            setTableInfo(prev => prev ? {
                ...prev,
                ...('displayName' in data ? { displayName: data.displayName || undefined } : {}),
                ...('pin' in data ? { pin: data.pin || undefined } : {}),
            } : prev);
            toast({ title: 'Table Updated', description: 'Table settings have been updated.' });
        } catch (err) {
            console.error('Error updating table info:', err);
            toast({ title: 'Update Failed', description: 'Could not save table settings.', variant: 'destructive' });
        }
    }, [firestore, tableId, toast]);

    const setTableLocked = useCallback(async (locked: boolean) => {
        if (!firestore || !tableId) return;
        try {
            const tableRef = doc(firestore, 'tables', tableId);
            const now = Timestamp.now();
            const thirtyDays = 30 * 24 * 60 * 60 * 1000;
            const expireAt = Timestamp.fromMillis(now.toMillis() + thirtyDays);
            if (locked) {
                await updateDoc(tableRef, { isSettled: true, settledAt: now, expireAt });
                setTableInfo(prev => prev ? { ...prev, isSettled: true, settledAt: now, expireAt } : prev);
                toast({ title: 'Game Locked', description: 'New players can no longer join this game.' });
            } else {
                await updateDoc(tableRef, { isSettled: false });
                setTableInfo(prev => prev ? { ...prev, isSettled: false } : prev);
                toast({ title: 'Game Unlocked', description: 'New players can now join this game.' });
            }
        } catch (err) {
            console.error('Error updating table lock:', err);
        }
    }, [firestore, tableId, toast]);

    const deleteTable = useCallback(async () => {
        if (!firestore || !tableId || !playersColRef) return false;
        try {
            const tableRef = doc(firestore, 'tables', tableId);
            const [playerSnapshot, tableSnap] = await Promise.all([
                getDocs(query(playersColRef)),
                getDoc(tableRef),
            ]);
            const alreadySettled = Boolean(tableSnap.exists() && tableSnap.data()?.lastSettlementId);
            if (playerSnapshot.docs.length > 0 && !alreadySettled) {
                const saved = await saveSettlement();
                if (!saved) return false;
            }
            if (playerSnapshot.docs.length > 0) {
                await deleteAllPlayers();
            }
            await deleteDoc(tableRef);
            toast({ title: 'Table Closed', description: `Table "${tableId}" has been permanently closed.` });
            return true;
        } catch (err) {
            console.error("Error closing table:", err);
            toast({ title: 'Close Failed', description: 'Could not close this table. Please try again.', variant: 'destructive' });
            return false;
        }
    }, [firestore, tableId, playersColRef, deleteAllPlayers, saveSettlement, toast]);

    const value = useMemo<GameContextType>(
        () => ({
            players: players || [],
            isLoading: isAuthLoading || isPlayersLoading,
            isReady: !!playersColRef && !!user && !isAuthLoading,
            tableInfo,
            settlements,
            createPlayer,
            deletePlayer,
            deleteAllPlayers,
            addRebuy,
            removeRebuy,
            updateBlackCoins,
            requestRebuy,
            approveRebuy,
            deleteTable,
            setHost,
            saveSettlement,
            isSavingSettlement,
            updateTableInfo,
            loadSettlements,
            setTableLocked,
        }),
        [
            players,
            playersColRef,
            user,
            isAuthLoading,
            isPlayersLoading,
            tableInfo,
            settlements,
            createPlayer,
            deletePlayer,
            deleteAllPlayers,
            addRebuy,
            removeRebuy,
            updateBlackCoins,
            requestRebuy,
            approveRebuy,
            deleteTable,
            setHost,
            saveSettlement,
            isSavingSettlement,
            updateTableInfo,
            loadSettlements,
            setTableLocked,
        ]
    );

    return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export function useGame() {
    const ctx = useContext(GameContext);
    if (!ctx) {
        throw new Error('useGame must be used within a GameProvider');
    }
    return ctx;
}
