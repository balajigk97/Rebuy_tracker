"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { collection, onSnapshot, query, where, type Timestamp } from "firebase/firestore";
import { Crown, ExternalLink, History } from "lucide-react";
import { useFirebase } from "@/firebase";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { normalizePlayerName } from "@/lib/settlement";
import { cn } from "@/lib/utils";

type SessionPlayerSummary = {
  name: string;
  buyIns: number;
  blackCoins: number;
  balance: number;
  isHost?: boolean;
};

type LedgerSessionDoc = {
  id: string;
  tableId: string;
  settledAt: Timestamp | null;
  totalPot: number;
  players: SessionPlayerSummary[];
};

export function PlayerGameHistory({ playerName }: { playerName: string }) {
  const { firestore, user } = useFirebase();
  const key = normalizePlayerName(playerName);
  const [sessions, setSessions] = useState<LedgerSessionDoc[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!firestore || !user || !key) return;
    setIsLoading(true);
    setLoadError(false);

    const sessionsQuery = query(
      collection(firestore, "ledgerSessions"),
      where("playerKeys", "array-contains", key)
    );

    const unsubscribe = onSnapshot(
      sessionsQuery,
      snapshot => {
        const list = snapshot.docs
          .map(docSnap => ({ id: docSnap.id, ...(docSnap.data() as Omit<LedgerSessionDoc, "id">) }))
          .sort((a, b) => (b.settledAt?.toMillis() ?? 0) - (a.settledAt?.toMillis() ?? 0));
        setSessions(list);
        setIsLoading(false);
      },
      error => {
        console.warn("Could not load player game history:", error);
        setLoadError(true);
        setIsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [firestore, user, key]);

  const gameRows = useMemo(() => {
    return sessions.map(session => {
      const me = (session.players || []).find(
        p => normalizePlayerName(p.name) === key
      );
      return {
        id: session.id,
        tableId: session.tableId,
        settledAt: session.settledAt,
        totalPot: session.totalPot,
        buyIns: me?.buyIns ?? 0,
        blackCoins: me?.blackCoins ?? 0,
        balance: me?.balance ?? 0,
        isHost: Boolean(me?.isHost),
      };
    });
  }, [sessions, key]);

  const totalNet = useMemo(
    () => gameRows.reduce((sum, row) => sum + row.balance, 0),
    [gameRows]
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <History className="h-5 w-5" /> Your Past Games
        </CardTitle>
        <CardDescription>
          All settled and imported poker sessions you participated in.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading your game history...</p>
        ) : loadError ? (
          <p className="text-sm text-destructive">Could not load your game history.</p>
        ) : gameRows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No imported or settled games yet. Once the admin imports or settles games, all of your sessions will appear here.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Games Played</p>
                <p className="text-xl font-bold">{gameRows.length}</p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Cumulative Net</p>
                <p
                  className={cn(
                    "text-xl font-bold",
                    totalNet > 0 && "text-green-600",
                    totalNet < 0 && "text-destructive"
                  )}
                >
                  {totalNet >= 0 ? "+" : "-"}${Math.abs(totalNet).toFixed(2)}
                </p>
              </div>
            </div>

            <div className="max-h-96 space-y-2 overflow-y-auto">
              {gameRows.map(game => (
                <div
                  key={game.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 font-medium">
                      <span className="truncate">{game.tableId}</span>
                      {game.isHost && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {game.settledAt ? game.settledAt.toDate().toLocaleDateString() : "Date unavailable"}
                      {" · "}
                      {game.buyIns} buy-in{game.buyIns === 1 ? "" : "s"}
                      {" · "}
                      {game.blackCoins} coins
                      {" · "}
                      ${game.totalPot.toFixed(0)} pot
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "font-bold",
                        game.balance > 0 && "text-green-600",
                        game.balance < 0 && "text-destructive"
                      )}
                    >
                      {game.balance >= 0 ? "+" : "-"}${Math.abs(game.balance).toFixed(2)}
                    </span>
                    <Button variant="ghost" size="sm" asChild>
                      <Link
                        href={`/player?table=${encodeURIComponent(game.tableId)}&name=${encodeURIComponent(playerName)}`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
