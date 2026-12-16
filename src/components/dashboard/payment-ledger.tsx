"use client";

import { useEffect, useMemo, useState } from "react";
import { FirebaseError } from "firebase/app";
import { collection, onSnapshot, query, where, type Timestamp } from "firebase/firestore";
import { CheckCircle, Clock3, DollarSign } from "lucide-react";
import { useFirebase } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { normalizePlayerName } from "@/lib/settlement";
import { confirmLedgerPaymentDirect } from "@/lib/ledger";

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

export function PaymentLedger({ playerName }: { playerName: string }) {
  const { firestore, user } = useFirebase();
  const { toast } = useToast();
  const key = normalizePlayerName(playerName);
  const [payments, setPayments] = useState<LedgerPayment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [savingPayment, setSavingPayment] = useState<string | null>(null);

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
      setPayments([...merged.values()].sort((a, b) => (b.settledAt?.toMillis() ?? 0) - (a.settledAt?.toMillis() ?? 0)));
      if (payerReady && recipientReady) setIsLoading(false);
    };
    const handleError = (error: Error) => {
      console.error("Could not load player payment ledger:", error);
      setLoadError(true);
      setIsLoading(false);
    };
    const unsubscribePayer = onSnapshot(payerQuery, snapshot => {
      payerDocs.clear();
      for (const doc of snapshot.docs) payerDocs.set(doc.id, { id: doc.id, ...doc.data() } as LedgerPayment);
      payerReady = true;
      update();
    }, handleError);
    const unsubscribeRecipient = onSnapshot(recipientQuery, snapshot => {
      recipientDocs.clear();
      for (const doc of snapshot.docs) recipientDocs.set(doc.id, { id: doc.id, ...doc.data() } as LedgerPayment);
      recipientReady = true;
      update();
    }, handleError);
    return () => {
      unsubscribePayer();
      unsubscribeRecipient();
    };
  }, [firestore, user, key]);

  const { owed, collect } = useMemo(() => payments.reduce((totals, payment) => {
    if (payment.fromConfirmedAt && payment.toConfirmedAt) return totals;
    if (payment.fromKey === key) totals.owed += payment.amount;
    if (payment.toKey === key) totals.collect += payment.amount;
    return totals;
  }, { owed: 0, collect: 0 }), [payments, key]);

  const confirm = async (payment: LedgerPayment, confirmation: "paid" | "received") => {
    if (!firestore) return;
    setSavingPayment(`${payment.id}:${confirmation}`);
    try {
      await confirmLedgerPaymentDirect(firestore, payment.id, confirmation);
      toast({
        title: confirmation === "paid" ? "Payment marked as paid" : "Receipt confirmed",
        description: "The other player will see the updated status immediately.",
      });
    } catch (error) {
      console.warn("Could not confirm ledger payment:", error);
      const description =
        error instanceof FirebaseError && error.code === "permission-denied"
          ? "You do not have permission to confirm this payment."
          : error instanceof Error && error.message
          ? error.message
          : "Please try again.";
      toast({ title: "Could not update payment", description, variant: "destructive" });
    } finally {
      setSavingPayment(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><DollarSign className="h-5 w-5" /> Outstanding Payments</CardTitle>
        <CardDescription>Historical and current transfers remain open until both players confirm.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 text-center">
          <div className="rounded-md border p-3">
            <p className="text-xs text-muted-foreground">You owe</p>
            <p className="text-xl font-bold text-destructive">${owed.toFixed(2)}</p>
          </div>
          <div className="rounded-md border p-3">
            <p className="text-xs text-muted-foreground">You are owed</p>
            <p className="text-xl font-bold text-green-600">${collect.toFixed(2)}</p>
          </div>
        </div>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading your payment history...</p>
        ) : loadError ? (
          <p className="text-sm text-destructive">Could not load the payment history.</p>
        ) : payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No imported or completed-game payments yet.</p>
        ) : (
          <div className="max-h-96 space-y-3 overflow-y-auto">
            {payments.map(payment => {
              const isPayer = payment.fromKey === key;
              const isComplete = Boolean(payment.fromConfirmedAt && payment.toConfirmedAt);
              const action = isPayer ? "paid" : "received";
              const alreadyConfirmed = isPayer ? payment.fromConfirmedAt : payment.toConfirmedAt;
              const counterpartConfirmed = isPayer ? payment.toConfirmedAt : payment.fromConfirmedAt;
              const actionKey = `${payment.id}:${action}`;
              return (
                <div key={payment.id} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="text-sm">
                      <p className="font-medium">
                        {isPayer ? `You pay ${payment.to}` : `${payment.from} pays you`}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {payment.tableId}{payment.settledAt ? ` · ${payment.settledAt.toDate().toLocaleDateString()}` : ""}
                      </p>
                    </div>
                    <span className="font-bold">${payment.amount.toFixed(2)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      {isComplete ? <CheckCircle className="h-3.5 w-3.5 text-green-600" /> : <Clock3 className="h-3.5 w-3.5" />}
                      {isComplete ? "Confirmed by both players" : alreadyConfirmed ? "Your confirmation recorded" : counterpartConfirmed ? "Waiting for your confirmation" : "Awaiting both confirmations"}
                    </p>
                    {!isComplete && !alreadyConfirmed && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={savingPayment !== null}
                        onClick={() => confirm(payment, action)}
                      >
                        {savingPayment === actionKey ? "Saving..." : isPayer ? "I paid" : "I received it"}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
