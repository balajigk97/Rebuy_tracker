"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PlayerNameInput } from "@/components/ui/player-name-input";
import { User, UserCog, History, Users, Layers, ShieldX } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useGame } from "@/contexts/game-context";
import { useFirebase, useCollection } from "@/firebase";
import { collection } from "firebase/firestore";
import { GoogleSignInButton } from "./google-sign-in-button";
import { useLinkedPlayerAccount } from "@/hooks/use-linked-player";
import { useToast } from "@/hooks/use-toast";
import { normalizePlayerName } from "@/lib/settlement";

const PLAYER_NAME_KEY = "poker_player_name";

export function RoleSelector() {
  const { firestore, user } = useFirebase();
  const [playerName, setPlayerName] = useState("");
  const [tableId, setTableId] = useState("");
  const [isCreatingNewTable, setIsCreatingNewTable] = useState(false);
  const [newTableId, setNewTableId] = useState("");
  const [savedPlayerName, setSavedPlayerName] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  
  const router = useRouter();
  const { players } = useGame();
  const { toast } = useToast();
  const { linkedAccount, isLoading: isLinkedAccountLoading } = useLinkedPlayerAccount();
  const isGoogleUser = user?.providerData.some(provider => provider.providerId === "google.com") ?? false;

  const tablesColRef = useMemo(() => {
    if (!firestore || !user) return null;
    return collection(firestore, 'tables');
  }, [firestore, user]);

  const { data: tables = [], isLoading: isTablesLoading } = useCollection<{ id: string; lastActive?: any; isSettled?: boolean; displayName?: string }>(tablesColRef);

  const activeTables = useMemo(() => {
    const list = tables || [];
    return [...list].sort((a, b) => {
      const aTime = a.lastActive?.toMillis() || 0;
      const bTime = b.lastActive?.toMillis() || 0;
      return bTime - aTime;
    });
  }, [tables]);

  const selectedTableSettled = useMemo(() => {
    const t = activeTables.find(t => t.id === tableId);
    return t?.isSettled ?? false;
  }, [activeTables, tableId]);

  // Set the first active table as default if available
  useEffect(() => {
    if (activeTables.length > 0 && !tableId && !isCreatingNewTable) {
      setTableId(activeTables[0].id);
    }
  }, [activeTables, tableId, isCreatingNewTable]);

  useEffect(() => {
    try {
      const savedName = localStorage.getItem(PLAYER_NAME_KEY);
      setSavedPlayerName(savedName);
      if (savedName) {
        setPlayerName(savedName);
      }
    } catch (e) {
      console.error("Could not access localStorage.", e);
    }
  }, []);

  useEffect(() => {
    setJoinError(null);
  }, [playerName, user?.uid, linkedAccount?.nameKey]);

  const validateLinkedAccount = (targetName: string): boolean => {
    if (linkedAccount && normalizePlayerName(targetName) !== linkedAccount.nameKey) {
      const message = `Your Google account (${user?.email ?? "signed-in account"}) is already linked to ${linkedAccount.name}. Join as ${linkedAccount.name} or switch Google accounts.`;
      setJoinError(message);
      toast({
        title: "Account Already Linked",
        description: message,
        variant: "destructive",
      });
      return false;
    }
    setJoinError(null);
    return true;
  };

  const handlePlayerJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = playerName.trim();
    const trimmedTable = tableId.trim().toLowerCase();
    if (trimmedName && trimmedTable && isGoogleUser && !isLinkedAccountLoading) {
      if (!validateLinkedAccount(trimmedName)) return;
      try {
        localStorage.setItem(PLAYER_NAME_KEY, trimmedName);
      } catch (e) {
        console.error("Could not set item in localStorage.", e);
      }
      router.push(`/player?table=${encodeURIComponent(trimmedTable)}&name=${encodeURIComponent(trimmedName)}`);
    }
  };
  
  const handleDealerJoin = () => {
    const targetTable = isCreatingNewTable ? newTableId.trim().toLowerCase() : tableId.trim().toLowerCase();
    if (targetTable) {
      router.push(`/dealer?table=${encodeURIComponent(targetTable)}`);
    }
  };

  const handleResumeSession = () => {
    const trimmedTable = tableId.trim().toLowerCase();
    if (savedPlayerName && trimmedTable && isGoogleUser && !isLinkedAccountLoading) {
      if (!validateLinkedAccount(savedPlayerName)) return;
      router.push(`/player?table=${encodeURIComponent(trimmedTable)}&name=${encodeURIComponent(savedPlayerName)}`);
    }
  };

  const handleJoinAsNew = () => {
    try {
      localStorage.removeItem(PLAYER_NAME_KEY);
    } catch (e) {
      console.error("Could not remove item from localStorage.", e);
    }
    setSavedPlayerName(null);
    setPlayerName("");
    setJoinError(null);
  };

  const handleDealerTableSelect = (val: string) => {
    if (val === "__CREATE_NEW__") {
      setIsCreatingNewTable(true);
      setNewTableId("");
    } else {
      setIsCreatingNewTable(false);
      setTableId(val);
    }
  };

  if (savedPlayerName) {
    return (
      <div className="space-y-4 text-center">
        <p className="text-primary-foreground/80">
          Welcome back, <strong className="font-bold text-accent">{savedPlayerName}</strong>!
        </p>
        <GoogleSignInButton />
        <div className="space-y-2 text-left">
          <Label htmlFor="resume-table" className="text-primary-foreground">Select Poker Table</Label>
          {isTablesLoading ? (
            <p className="text-sm text-primary-foreground/60">Loading tables...</p>
          ) : activeTables.length === 0 ? (
            <p className="text-sm text-destructive font-semibold">No active tables found.</p>
          ) : (
            <Select onValueChange={(val) => setTableId(val)} value={tableId}>
              <SelectTrigger className="bg-background/80 text-foreground">
                <SelectValue placeholder="Choose a table..." />
              </SelectTrigger>
              <SelectContent>
                {activeTables.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.displayName ? `${t.displayName} (${t.id})` : `Table: ${t.id}`}
                    {t.isSettled ? ' - Settled' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        {joinError && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/15 p-3 text-left">
            <ShieldX className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <p className="text-xs font-medium text-destructive">{joinError}</p>
          </div>
        )}
        <Button onClick={handleResumeSession} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground" disabled={!tableId || !isGoogleUser || isLinkedAccountLoading}>
          <History className="mr-2 h-4 w-4" />
          Resume Session
        </Button>
        <Button onClick={handleJoinAsNew} variant="link" className="w-full text-primary-foreground/60">
          Join as new player
        </Button>
      </div>
    );
  }

  return (
    <Tabs defaultValue="player" className="w-full">
      <TabsList className="grid w-full grid-cols-2 bg-primary/20">
        <TabsTrigger value="player" className="data-[state=active]:bg-accent data-[state=active]:text-accent-foreground">
          <User className="mr-2 h-4 w-4" /> Player
        </TabsTrigger>
        <TabsTrigger value="dealer" className="data-[state=active]:bg-accent data-[state=active]:text-accent-foreground">
          <UserCog className="mr-2 h-4 w-4" /> Dealer
        </TabsTrigger>
      </TabsList>
      
      <TabsContent value="player" className="mt-4 space-y-4">
        <GoogleSignInButton />
        {!isGoogleUser ? (
          <p className="text-center text-xs text-primary-foreground/70">
            Sign in with Google before joining so your settlement history stays linked to you.
          </p>
        ) : linkedAccount && (
          <p className="text-center text-xs text-primary-foreground/70">
            Signed-in account is linked to <strong className="text-accent">{linkedAccount.name}</strong>. Switch Google accounts to join as another player.
          </p>
        )}
        <form onSubmit={handlePlayerJoin} className="space-y-4">
          <div className="space-y-2">
            <Label className="text-primary-foreground">Select Poker Table</Label>
            {isTablesLoading ? (
              <p className="text-sm text-primary-foreground/60">Loading tables...</p>
            ) : activeTables.length === 0 ? (
              <div className="rounded-lg bg-destructive/15 border border-destructive/30 p-3 text-center">
                <p className="text-xs text-destructive font-semibold">No active tables found. Ask the dealer to create one.</p>
              </div>
            ) : (
              <>
                <Select onValueChange={(val) => setTableId(val)} value={tableId}>
                  <SelectTrigger className="bg-background/80 text-foreground">
                    <div className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-muted-foreground" />
                      <SelectValue placeholder="Select an active table..." />
                    </div>
                  </SelectTrigger>
                  <SelectContent>
                    {activeTables.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.displayName ? `${t.displayName} (${t.id})` : `Table: ${t.id}`}
                        {t.isSettled ? ' - Settled' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedTableSettled && (
                  <div className="flex items-center gap-2 p-2 rounded-md bg-destructive/15 border border-destructive/30">
                    <ShieldX className="h-4 w-4 text-destructive shrink-0" />
                    <p className="text-xs text-destructive font-medium">This game has been settled. Only existing players can view results.</p>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="name" className="text-primary-foreground">Player Name</Label>
            <PlayerNameInput
              id="name"
              placeholder="Enter your name to join"
              value={playerName}
              onChange={setPlayerName}
              className="bg-background/80 text-foreground"
            />
          </div>



          {joinError && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/15 p-3">
              <ShieldX className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <p className="text-xs font-medium text-destructive">{joinError}</p>
            </div>
          )}

          <Button type="submit" className="w-full bg-primary hover:bg-primary/90 text-primary-foreground" disabled={!playerName.trim() || !tableId || !isGoogleUser || isLinkedAccountLoading}>
            Join Game
          </Button>
        </form>
      </TabsContent>

      <TabsContent value="dealer" className="mt-4 space-y-4">
         <div className="space-y-4">
            <div className="space-y-2">
              <Label className="text-primary-foreground font-medium">Select or Create Table</Label>
              <Select onValueChange={handleDealerTableSelect} value={isCreatingNewTable ? "__CREATE_NEW__" : tableId}>
                <SelectTrigger className="bg-background/80 text-foreground">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-muted-foreground" />
                    <SelectValue placeholder="Select table or create new..." />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  {activeTables.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      Join Table: {t.id}
                    </SelectItem>
                  ))}
                  <SelectItem value="__CREATE_NEW__" className="text-primary font-semibold flex items-center gap-1">
                    + Create New Table...
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {isCreatingNewTable && (
              <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
                <Label htmlFor="newTableId" className="text-primary-foreground font-semibold text-accent">New Table Name</Label>
                <Input
                  id="newTableId"
                  placeholder="e.g. table-alpha, omega"
                  value={newTableId}
                  onChange={(e) => setNewTableId(e.target.value)}
                  className="bg-background/80 text-foreground"
                  required
                />
              </div>
            )}

            <p className="text-sm text-primary-foreground/80 text-center">
                Proceed to the password-protected dashboard to manage the game.
            </p>
            
            <Button 
              onClick={handleDealerJoin} 
              className="w-full bg-primary hover:bg-primary/90 text-primary-foreground" 
              disabled={isCreatingNewTable ? !newTableId.trim() : !tableId}
            >
                Enter as Dealer
            </Button>
        </div>
      </TabsContent>
    </Tabs>
  );
}
