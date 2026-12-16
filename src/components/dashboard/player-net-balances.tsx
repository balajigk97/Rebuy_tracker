"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where, type Timestamp } from "firebase/firestore";
import { Scale } from "lucide-react";
import { useFirebase } from "@/firebase";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { normalizePlayerName } from "@/lib/settlement";

type LedgerPayment = {
  id: string;
  tableId: string;
  from: string;
  to: string;
  fromKey: string;
  toKey: string;
  amount: number;
  settledAt: Timestamp | null;
  fromConfirmedAt: Timestamp | null;
  toConfirmedAt: Timestamp | null;
};

type CounterpartySummary = {
  key: string;
  name: string;
  owedToMe: number;
  owedToThem: number;
  net: number;
  transferCount: number;
};

export function PlayerNetBalances({ playerName }: { playerName: string }) {
  const { firestore, user } = useFirebase();
  const key = normalizePlayerName(playerName);
  const [payments, setPayments] = useState<LedgerPayment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!firestore || !user || !key) return;
    setIsLoading(true);
    setLoadError(false);

    const payerQuery = query(collection(firestore, "ledgerPayments"), where("fromKey", "==", key));
    const recipientQuery = query(collection(firestore, "ledgerPayments"), where("toKey", "==", key));
    const payerDocs = new Map<string, LedgerPayment>();
    const recipientDocs = new Map<string, LedgerPayment>();
    let payerReady = false;
    let recipientReady = false;

    const update = () => {
      const merged = new Map<string, LedgerPayment>([...payerDocs, ...recipientDocs]);
      setPayments([...merged.values()]);
      if (payerReady && recipientReady) setIsLoading(false);
    };

    const handleError = (error: Error) => {
      console.warn("Could not load net balances by player:", error);
      setLoadError(true);
      setIsLoading(false);
    };

    const unsubscribePayer = onSnapshot(
      payerQuery,
      snapshot => {
        payerDocs.clear();
        for (const doc of snapshot.docs) {
          payerDocs.set(doc.id, { id: doc.id, ...doc.data() } as LedgerPayment);
        }
        payerReady = true;
        update();
      },
      handleError
    );

    const unsubscribeRecipient = onSnapshot(
      recipientQuery,
      snapshot => {
        recipientDocs.clear();
        for (const doc of snapshot.docs) {
          recipientDocs.set(doc.id, { id: doc.id, ...doc.data() } as LedgerPayment);
        }
        recipientReady = true;
        update();
      },
      handleError
    );

    return () => {
      unsubscribePayer();
      unsubscribeRecipient();
    };
  }, [firestore, user, key]);

  const { oweMe, iOwe, settledEven } = useMemo(() => {
    const byPlayer = new Map<string, CounterpartySummary>();

    for (const payment of payments) {
      if (payment.fromConfirmedAt && payment.toConfirmedAt) continue;

      const isPayer = payment.fromKey === key;
      const otherKey = isPayer ? payment.toKey : payment.fromKey;
      const otherName = isPayer ? payment.to : payment.from;
      if (!otherKey || otherKey === key) continue;

      const entry = byPlayer.get(otherKey) ?? {
        key: otherKey,
        name: otherName,
        owedToMe: 0,
        owedToThem: 0,
        net: 0,
        transferCount: 0,
      };

      if (isPayer) {
        entry.owedToThem = Number((entry.owedToThem + payment.amount).toFixed(2));
      } else {
        entry.owedToMe = Number((entry.owedToMe + payment.amount).toFixed(2));
      }
      entry.net = Number((entry.owedToMe - entry.owedToThem).toFixed(2));
      entry.transferCount += 1;
      byPlayer.set(otherKey, entry);
    }

    const all = [...byPlayer.values()];
    return {
      oweMe: all.filter(item => item.net > 0.005).sort((a, b) => b.net - a.net),
      iOwe: all.filter(item => item.net < -0.005).sort((a, b) => a.net - b.net),
      settledEven: all
        .filter(item => Math.abs(item.net) <= 0.005)
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [payments, key]);

  const hasAny = oweMe.length > 0 || iOwe.length > 0 || settledEven.length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Scale className="h-5 w-5" /> Cumulative Balances by Player
        </CardTitle>
        <CardDescription>
          Net open amount each player owes you or you owe each player across all games.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Calculating cumulative balances...</p>
        ) : loadError ? (
          <p className="text-sm text-destructive">Could not load cumulative balances.</p>
        ) : !hasAny ? (
          <p className="text-sm text-muted-foreground">
            All settled up — no open balances with other players.
          </p>
        ) : (
          <>
            {oweMe.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-green-600">
                  Owes You
                </h4>
                <div className="space-y-2">
                  {oweMe.map(entry => (
                    <div
                      key={entry.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-green-500/20 bg-green-500/10 p-3"
                    >
                      <div className="text-sm">
                        <p className="font-medium">
                          <span className="font-bold">{entry.name}</span> owes you
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {entry.transferCount} open transfer{entry.transferCount === 1 ? "" : "s"}
                          {entry.owedToThem > 0 &&
                            ` · Owes you $${entry.owedToMe.toFixed(2)}, you owe $${entry.owedToThem.toFixed(2)}`}
                        </p>
                      </div>
                      <span className="text-lg font-bold text-green-600">
                        +${entry.net.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {iOwe.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-destructive">
                  You Owe
                </h4>
                <div className="space-y-2">
                  {iOwe.map(entry => (
                    <div
                      key={entry.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/20 bg-destructive/10 p-3"
                    >
                      <div className="text-sm">
                        <p className="font-medium">
                          You owe <span className="font-bold">{entry.name}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {entry.transferCount} open transfer{entry.transferCount === 1 ? "" : "s"}
                          {entry.owedToMe > 0 &&
                            ` · You owe $${entry.owedToThem.toFixed(2)}, owes you $${entry.owedToMe.toFixed(2)}`}
                        </p>
                      </div>
                      <span className="text-lg font-bold text-destructive">
                        -${Math.abs(entry.net).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {settledEven.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Offset / Even
                </h4>
                <div className="space-y-2">
                  {settledEven.map(entry => (
                    <div
                      key={entry.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                    >
                      <div className="text-sm">
                        <p className="font-medium">
                          Even with <span className="font-bold">{entry.name}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {entry.transferCount} open transfer{entry.transferCount === 1 ? "" : "s"} · Owes you ${entry.owedToMe.toFixed(2)}, you owe ${entry.owedToThem.toFixed(2)}
                        </p>
                      </div>
                      <span className="text-lg font-bold text-muted-foreground">$0.00</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
