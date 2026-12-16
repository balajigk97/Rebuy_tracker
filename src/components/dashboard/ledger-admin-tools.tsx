"use client";

import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { CheckCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { useToast } from "@/hooks/use-toast";
import { useFirebase } from "@/firebase";
import {
  approvePlayerLinkDirect,
  importLegacySettlementsDirect,
  listLegacySettlementsDirect,
  listPlayerLinkRequestsDirect,
  rejectPlayerLinkDirect,
  type LegacySettlement,
  type PlayerLinkRequest,
} from "@/lib/ledger";

export function LedgerAdminTools() {
  const { firestore, user, isAdmin } = useFirebase();
  const { toast } = useToast();
  const isGoogleUser = user?.providerData.some(provider => provider.providerId === "google.com") ?? false;
  const userUid = user?.uid;
  const [isLoading, setIsLoading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [sessions, setSessions] = useState<LegacySettlement[]>([]);
  const [linkRequests, setLinkRequests] = useState<PlayerLinkRequest[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const refreshAdminData = useCallback(async () => {
    if (!firestore) return;
    setIsLoading(true);
    try {
      const [sessionList, requestList] = await Promise.all([
        listLegacySettlementsDirect(firestore),
        listPlayerLinkRequestsDirect(firestore),
      ]);
      setSessions(sessionList);
      setLinkRequests(requestList);
      setSelected(new Set(sessionList.filter(session => !session.imported).map(session => session.key)));
    } catch (error) {
      console.warn("Could not load ledger admin data:", error);
      toast({
        title: "Could not load admin tools",
        description: "Check that Firestore security rules are deployed and you are signed in as admin.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }, [firestore, toast]);

  useEffect(() => {
    if (!isGoogleUser || !isAdmin || !firestore) return;
    void refreshAdminData();
  }, [firestore, isAdmin, isGoogleUser, refreshAdminData, userUid]);

  const toggleSession = (key: string, checked: boolean) => {
    setSelected(current => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const importSelected = async () => {
    if (!firestore) return;
    const toImport = sessions.filter(session => selected.has(session.key) && !session.imported);
    if (toImport.length === 0) return;
    setIsImporting(true);
    try {
      const result = await importLegacySettlementsDirect(
        firestore,
        toImport.map(({ tableId, settlementId, source }) => ({ tableId, settlementId, source }))
      );
      const { importedCount } = result;
      toast({ title: "Historical settlements imported", description: `${importedCount} session${importedCount === 1 ? "" : "s"} added as unpaid.` });
      await refreshAdminData();
    } catch (error) {
      console.warn("Historical settlement import failed:", error);
      toast({
        title: "Import failed",
        description: error instanceof Error && error.message ? error.message : "Some sessions may not have imported. Refresh the list and retry.",
        variant: "destructive",
      });
    } finally {
      setIsImporting(false);
    }
  };

  const approveLink = async (requestId: string) => {
    if (!firestore) return;
    try {
      await approvePlayerLinkDirect(firestore, requestId);
      toast({ title: "Player linked", description: "The player can now view and confirm their ledger payments." });
      await refreshAdminData();
    } catch (error) {
      console.warn("Player account link approval failed:", error);
      const description = error instanceof Error && error.message ? error.message : "Refresh and try again.";
      toast({ title: "Could not approve account link", description, variant: "destructive" });
    }
  };

  const rejectLink = async (requestId: string) => {
    if (!firestore) return;
    try {
      await rejectPlayerLinkDirect(firestore, requestId);
      toast({ title: "Link request rejected" });
      await refreshAdminData();
    } catch (error) {
      console.warn("Player account link rejection failed:", error);
      const description = error instanceof Error && error.message ? error.message : "Refresh and try again.";
      toast({ title: "Could not reject account link", description, variant: "destructive" });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" /> Settlement Ledger Admin</CardTitle>
        <CardDescription>
          Review player links and choose saved games for the unpaid ledger. The testing table is excluded; snapshots already deleted by cleanup cannot be imported.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!isGoogleUser ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Sign in with the configured admin Google account to manage imports and player links.</p>
            <GoogleSignInButton />
          </div>
        ) : !isAdmin ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Admin tools are available only to the configured administrator.</p>
            <GoogleSignInButton />
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">Player link requests</h3>
              <Button variant="outline" size="sm" onClick={refreshAdminData} disabled={isLoading}>
                <RefreshCw className="mr-2 h-4 w-4" /> Refresh
              </Button>
            </div>
            {linkRequests.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pending account links.</p>
            ) : (
              <div className="space-y-2">
                {linkRequests.map(request => (
                  <div key={request.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
                    <span><strong>{request.name}</strong> · {request.tableId} · {request.email}</span>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => approveLink(request.id)}>Approve link</Button>
                      <Button size="sm" variant="outline" onClick={() => rejectLink(request.id)}>Reject</Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold">Saved settlement sessions</h3>
                  <p className="text-xs text-muted-foreground">Unselected sessions remain available to import later.</p>
                </div>
                <Button onClick={importSelected} disabled={isImporting || isLoading || selected.size === 0}>
                  {isImporting ? "Importing..." : `Import selected (${selected.size})`}
                </Button>
              </div>
              {sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No saved settlements found outside the testing table.</p>
              ) : (
                <div className="max-h-96 space-y-2 overflow-y-auto">
                  {sessions.map(session => (
                    <label key={session.key} className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
                      <Checkbox
                        checked={session.imported || selected.has(session.key)}
                        disabled={session.imported}
                        onCheckedChange={checked => toggleSession(session.key, checked === true)}
                      />
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="flex flex-wrap items-center gap-2 font-medium">
                          {session.tableId}
                          {session.settledAt ? format(new Date(session.settledAt), "MMM d, yyyy h:mm a") : "Date unavailable"}
                          {session.source === "table" && !session.imported && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                              Restored table
                            </span>
                          )}
                          {session.imported && <span className="text-xs text-green-600">Imported</span>}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {session.players.map(player => player.name).join(", ")} · ${session.totalPot.toFixed(2)} pot · {session.transactionCount} transfer{session.transactionCount === 1 ? "" : "s"}
                        </span>
                      </span>
                      {session.imported && <CheckCircle className="h-4 w-4 text-green-600" />}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
