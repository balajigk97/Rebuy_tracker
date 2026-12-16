# Rebuy Tracker

A real-time poker rebuy tracking app for home games. The dealer manages the table while players track their buy-ins, view live standings, and see settlement payouts — all from their phones.

**Live:** [https://rebuy-app-6d0b5.web.app](https://rebuy-app-6d0b5.web.app)

---

## Features

### Dealer Dashboard (password-protected, scoped per table)
- Add/remove players with autocomplete from 15 predefined names
- Track buy-ins and black coin counts per player
- Designate a host (earns $2.50/player host fee)
- Approve player rebuy requests with browser push notifications
- View live pot total, balance status, and settlement suggestions
- Save settlement snapshots to Firestore atomically alongside persistent ledger entries (prevents duplicate saves per game)
- Lock/unlock games to prevent new player joins after settlement
- Reset game (saves stats to Hall of Fame) or close table permanently
- Share join link for players to scan and join directly
- Configure table display name and custom dealer PIN
- View settlement history
- **Settlement Ledger Admin**: Approve/reject player Google account link requests and import saved settlements or restored balanced tables into the persistent ledger

### Player View
- Real-time buy-in count, black coin count, and net balance (including host fee)
- Request rebuys (dealer gets notified)
- Personal settlement payouts ("You pay X" / "X pays you")
- Full table standings with buy-in timestamp tooltips
- Complete settlement breakdown visible when game is balanced
- Google-linked player identities with admin-approved account linking (prevents an already-linked Google account from joining under a different player name)
- **Outstanding Payments**: Cumulative unpaid transfers across imported and newly settled games with two-sided payer/recipient confirmations
- **Cumulative Balances by Player**: Net open amount each player owes you or you owe each player across all games
- **Your Past Games**: Complete history of settled/imported sessions you participated in with buy-ins, coins, net profit/loss, and quick links to each table

### Hall of Fame (`/stats`)
- Lifetime leaderboard across all games
- Tracks games played, total buy-ins, and net profit per player
- Trophy/medal icons for top 3 players
- Stats saved automatically when dealer resets a game

### Save as Image
- Capture settlement card as a PNG using `html2canvas`
- Mobile: shares via Web Share API
- Desktop: downloads as `settlement.png`
- Handles dark mode background and CSS animation interference

### Installable Mobile App (PWA)
- Works on both **iPhone (Safari)** and **Android (Chrome)** with zero app store fees
- Standalone full-screen experience with custom poker-chip app icons (`192px`, `512px`, maskable, and Apple Touch Icon)
- Firebase-safe service worker (`public/sw.js`) with network-first updates and automatic cache refresh
- In-app **Install App** button on the home page (native install prompt on Android/Chrome; 2-step guide dialog on iPhone Safari; hides automatically once installed)

### Player Quick Guide (5 Steps)
1. **Open & Sign In:** Go to [https://rebuy-app-6d0b5.web.app](https://rebuy-app-6d0b5.web.app) (or open the dealer's invite link) and tap **Sign in with Google**. *(Optional: tap **Install App** on Android or **Share → Add to Home Screen** on iPhone to install it on your phone.)*
2. **Join Your Table:** Pick the active table, enter your player name, and tap **Join Game**. First-time players wait briefly for one-time admin approval linking their Google account to their name.
3. **Track & Rebuy:** View live buy-ins, black coins, net balance, and table standings; tap **Request Re-buy** whenever you need another buy-in so the dealer is notified.
4. **Check Cash-Out Payouts:** Once final black coins are entered and the table balances, view **Your Payouts** and the **Settlement** breakdown (including the $2.50 host fee).
5. **Confirm Payments & History:** Use **Outstanding Payments** (**I paid** / **I received it**) for two-sided confirmations, **Cumulative Balances by Player** for net totals per player, and **Your Past Games** for full session history.

### Game Lifecycle
- **Open** — new players can join freely
- **Settled/Locked** — settlement saved, new players blocked, existing players view results
- **30-day retention** — settled games auto-delete after 30 days
- **Reset** — clears players, saves stats to Hall of Fame, unlocks table for new game
- **Close** — saves final settlement, deletes table permanently

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 15.5.9 with Turbopack |
| UI | React 18, Tailwind CSS 3.4, Radix UI primitives |
| Icons | Lucide React |
| Backend | Firebase Firestore (Spark free plan — no Cloud Functions required) |
| Auth | Firebase Anonymous Authentication and Google sign-in for player/admin identity |
| PWA | Web App Manifest (`manifest.webmanifest`), custom icons, Firebase-safe service worker |
| Hosting | Firebase Hosting (static export) |
| CI/CD | GitHub Actions (auto-deploy on push to main) |
| Image Capture | html2canvas |
| Charts | Recharts |
| Theming | Custom dark/light mode (`localStorage` + `dark` class) |
| Fonts | Inter (body), Space Grotesk (headlines) |

---

## Architecture

### Static Export

The app uses `output: 'export'` in Next.js config, producing fully static HTML/JS/CSS. No server runtime — everything runs client-side with Firebase as the backend.

### Firebase Projects

| Purpose | Project ID |
|---------|-----------|
| Backend (Firestore, Auth) | `studio-5405097189-679c4` |
| Hosting | `rebuy-app-6d0b5` |

### Firestore Data Model

```
players/{playerId}                    # Legacy global players collection
playerStats/{playerName}              # Lifetime stats (Hall of Fame)
  ├── name, gamesPlayed, totalBuyIns
  ├── totalProfit, lastPlayed
tables/{tableId}                      # Game tables
  ├── id, displayName, pin, lastActive
  ├── isSettled, settledAt, expireAt  # Game lock & optional 30-day TTL
  ├── lastSettlementId                # Prevents duplicate settlement saves
  ├── players/{playerId}              # Table-scoped players
  │   ├── name, blackCoins, createdAt
  │   ├── rebuyTimestamps[], isHost
  │   └── hasPendingRebuyRequest
  └── settlements/{settlementId}      # Settlement snapshots
      ├── settledAt, expireAt
      ├── players[], transactions[]
      └── totalPot
playerNameOwners/{normalizedName}     # Admin-approved Google UID for a player name
playerAccounts/{uid}                  # Player identity mapping (uid, nameKey, name, email)
playerLinkRequests/{uid}__<hash>      # Requests awaiting admin review
ledgerSessions/{sessionId}            # Persistent settlement records (+ playerKeys[] for per-player history)
ledgerPayments/{paymentId}            # Transfers and two-party confirmations
```

### Security Rules

Players use Google sign-in for their identity. A configured admin approves account-to-player-name links via Firestore transactions, and Firestore Security Rules enforce two-sided payment confirmations directly on the free Spark plan (no Cloud Functions required).

```
players/{playerId}                    → read, write if auth != null
playerStats/{playerId}                → read, write if auth != null
tables/{tableId}                      → read, write if auth != null
  /players/{playerId}                 → read, write if auth != null
  /settlements/{settlementId}         → authenticated read; admin-only writes
/{path=**}/settlements/{settlementId} → admin collectionGroup read (for historical imports)
ledgerSessions/{sessionId}            → admin or linked participant read (`playerKeys`); admin create; immutable
ledgerPayments/{paymentId}            → read by linked payer, recipient, or admin; admin create; payer/recipient one-time confirmation update
playerNameOwners/{nameKey}            → owner/admin get; admin writes
playerAccounts/{uid}                  → owner/admin get; admin writes
playerLinkRequests/{requestId}        → requester/admin get; Google user pending create & rejected resubmit; admin approve/reject
```

### Settlement Ledger Setup

1. Enable the Google provider under Firebase Authentication and add the local and production app domains to the authorized domains list.
2. Deploy Firestore security rules with `npx -y firebase-tools@latest deploy --only firestore:rules --project studio-5405097189-679c4`.
3. Sign in to the dealer dashboard using the configured admin Google account (`balajigk97@gmail.com`). The admin panel lets the admin approve player-name links and choose saved settlements to import. The `testing` table is excluded; unselected sessions remain available for a later import.
4. Newly saved non-test settlements write both the settlement snapshot and ledger transfers atomically. Imported and new transfers begin unpaid. A transfer is cleared only after the payer confirms payment and the recipient confirms receipt.

The ledger is retained independently of the table's 30-day cleanup. Historical import can only include settlement snapshots that still exist in Firestore; sessions already deleted by cleanup must be restored from a backup before they can be imported.

---

## Project Structure

```
public/
├── apple-touch-icon.png                  # 180x180 iOS home-screen icon
├── manifest.webmanifest                  # PWA manifest (standalone, theme/icons)
├── sw.js                                 # Firebase-safe service worker
└── icons/
    ├── icon-192.png                      # 192x192 PWA icon
    ├── icon-512.png                      # 512x512 PWA icon
    └── icon-maskable-512.png             # 512x512 Android adaptive/maskable icon

src/
├── app/
│   ├── layout.tsx                    # Root layout, Firebase provider, theme
│   ├── page.tsx                      # Home page, role selector, expired game cleanup
│   ├── (game)/
│   │   ├── layout.tsx                # Auth guard + GameProvider wrapper
│   │   ├── dealer/page.tsx           # Password-protected dealer dashboard
│   │   └── player/page.tsx           # Player view with settled-game guard
│   ├── join/page.tsx                 # Join via shared link
│   └── stats/page.tsx                # Hall of Fame leaderboard
├── components/
│   ├── auth/
│   │   ├── auth-initialization-error.tsx # Auth setup failure recovery dialog
│   │   ├── google-sign-in-button.tsx     # Google popup/redirect sign-in for players/admin
│   │   └── role-selector.tsx             # Player/Dealer tab selector with linked-account guard
│   ├── dashboard/
│   │   ├── app-header.tsx                # Sticky header, theme toggle, pot display
│   │   ├── dealer-view.tsx               # Full dealer dashboard layout
│   │   ├── distro-suggestion.tsx         # Settlement card with save-as-image
│   │   ├── ledger-admin-tools.tsx        # Account approvals and historical/restored table imports
│   │   ├── payment-ledger.tsx            # Cumulative outstanding transfers & confirmations
│   │   ├── player-game-history.tsx       # Personal history of all settled/imported games
│   │   ├── player-list.tsx               # Player table (dealer: editable, player: read-only)
│   │   ├── player-net-balances.tsx       # Net cumulative owed/owed-to totals per counterparty
│   │   ├── player-view.tsx               # Player's personal dashboard
│   │   └── totals.tsx                    # Pot total and balance status card
│   ├── shared/
│   │   ├── confirmation-dialog.tsx       # Reusable confirm dialog (Radix AlertDialog)
│   │   ├── install-app-button.tsx        # Android install prompt & iPhone Safari install dialog
│   │   └── pwa-register.tsx              # Production service worker registration
│   └── ui/                               # shadcn/ui component library
│       └── player-name-input.tsx         # Autocomplete with keyboard navigation
├── contexts/
│   └── game-context.tsx                  # Central state: players, settlements, table lock
├── firebase/
│   ├── client-provider.tsx               # Client-side Firebase bootstrap wrapper
│   ├── config.ts                         # Firebase project config
│   ├── error-emitter.ts                  # Permission & auth error event bus
│   ├── errors.ts                         # Custom Firestore error types
│   ├── index.ts                          # Firebase init and barrel exports
│   ├── non-blocking-login.tsx            # Deduplicated anonymous sign-in helper
│   └── provider.tsx                      # Auth state & verified admin-email context
├── hooks/
│   ├── use-linked-player.ts              # Live subscription to playerAccounts/{uid}
│   ├── use-mobile.tsx                    # Mobile breakpoint detection
│   └── use-toast.ts                      # Toast notification hook
└── lib/
    ├── known-players.ts                  # 15 predefined player names for autocomplete
    ├── ledger.ts                         # Direct Firestore Spark-plan ledger & linking operations
    ├── placeholder-images.ts             # Background images for login screens
    ├── settlement.ts                     # Settlement algorithm, name normalization, constants
    ├── types.ts                          # TypeScript types (Player, Table, etc.)
    └── utils.ts                          # cn() utility for class merging
```

> **Note:** The `functions/` directory is retained for reference only and is not deployed or required—the app runs entirely on the free Firebase Spark plan using direct Firestore transactions and `firestore.rules`.

---

## Key Workflows

### 1. Game Setup (Dealer)

```
Home Page → Select "Dealer" tab → Pick existing table or create new
→ Enter dealer password (default: test1234, or custom PIN)
→ Dealer Dashboard loads
→ Add players (autocomplete dropdown, excludes already-seated)
→ Share join link with players
```

### 2. Player Joins

```
Home Page → Sign in with Google → Select "Player" tab → Pick table → Enter name → Join
  — or —
Scan join link → Sign in with Google → Enter name → Join
→ If the Google account is already linked to a different player name, joining is blocked with an error (and no player is added)
→ First-time players submit a link request and wait for admin approval
→ Once approved, players see live buy-ins, standings, payouts, Outstanding Payments, Cumulative Balances by Player, and Your Past Games
```

### 3. During the Game

```
Player requests rebuy → Dealer gets notification → Approves/denies
Dealer adds/removes rebuys manually
Dealer updates black coin counts as players cash out
Totals card shows live balance status (balanced = ready for settlement)
```

### 4. Settlement

```
All black coins entered → Totals show "balanced"
→ Settlement card shows optimized payment list
→ Players see personal "You pay X" / "X pays you" cards
→ Dealer clicks "Save Settlement Snapshot"
  → Saved to Firestore with 30-day retention
  → Table auto-locked (no new players)
  → Existing players can still view results
  → Non-test settlement transfers are copied to the persistent ledger
  → Payer and recipient each confirm the transfer
→ Dealer can also manually Lock/Unlock via "Game Access" card
```

### 5. Game Reset / New Round

```
Dealer clicks "Reset Game"
→ Player stats saved to Hall of Fame (atomic increments)
→ All players removed
→ Table unlocked for new players
→ New round begins
```

### 6. 30-Day Cleanup

```
Admin visits home page
→ App queries tables where expireAt <= now
→ Deletes expired tables + their players + settlements subcollections
→ Restored historical tables without expireAt and persistent ledgerSessions/ledgerPayments are retained indefinitely
```

---

## Settlement Algorithm

Located in `src/lib/settlement.ts`:

| Constant | Value |
|----------|-------|
| `BUYIN_VALUE` | $5 per buy-in |
| `HOST_FEE` | $2.50 per player |

**Steps:**
1. Calculate each player's net: `(blackCoins - buyIns) * $5`
2. Subtract host fee from non-host players, add collected fees to host
3. Split players into debtors (negative balance) and creditors (positive balance)
4. Sort both lists by magnitude (largest first)
5. Greedily match largest debtor to largest creditor, transferring the minimum of both
6. Repeat until all balances are zero

This produces the minimum number of transactions to settle all debts.

---

## Getting Started

### Prerequisites

- Node.js 20+
- npm

### Install & Run

```bash
git clone https://github.com/balajigk97/Rebuy_tracker.git
cd Rebuy_tracker
npm install
npm run dev
```

The app starts at `http://localhost:9002` (or the next available port).

### Typecheck & Build for Production

```bash
npm run typecheck
npm run build
```

Outputs static files to `out/` directory.

### Deploy to Firebase Hosting & Firestore Rules

Hosting deploys automatically on push to `main` via GitHub Actions. Manual commands:

```bash
# Deploy static web app to Firebase Hosting
npx -y firebase-tools@latest deploy --only hosting --project rebuy-app-6d0b5

# Deploy Firestore Security Rules (Spark free plan — no Cloud Functions needed)
npx -y firebase-tools@latest deploy --only firestore:rules --project studio-5405097189-679c4
```

### Environment Variables (optional)

| Variable | Purpose | Default |
|----------|---------|---------|
| `NEXT_PUBLIC_DEALER_PASSWORD` | Default dealer password | `test1234` |
| `NEXT_PUBLIC_ADMIN_EMAIL` | Admin Google email for ledger/settlement UI checks (enforced server-side in `firestore.rules`) | `balajigk97@gmail.com` |

The dealer PIN can also be set per-table via Table Settings in the dealer dashboard.

---

## Predefined Players

The autocomplete dropdown includes 15 predefined names (custom names also accepted):

Anil, Balaji, Madhu, Raghu, Koti, Sudheer, Umesh, Karthik, Pruthvi, Sricharan, Shankar, Prasad, Sagar, Sravan, Siva

Edit `src/lib/known-players.ts` to customize.

---

## CI/CD

GitHub Actions workflow (`.github/workflows/firebase-deploy.yml`) runs on every push to `main`:

1. Checkout code
2. Setup Node.js 20 with npm cache
3. `npm ci` (clean install)
4. `npm run build` (static export)
5. Deploy to Firebase Hosting (`rebuy-app-6d0b5`, live channel)

**Required GitHub Secret:** `FIREBASE_SERVICE_ACCOUNT` — Firebase service account JSON for the hosting project.

---

## Dark Mode

- Toggle via sun/moon icon in the header
- Persists to `localStorage`
- Respects system preference on first visit
- Flash-of-unstyled-content prevented via inline script in `<head>`
- Save-as-image detects dark mode and uses appropriate background color (`#0c1e1e`)
