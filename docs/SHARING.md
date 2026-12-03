# Sync & sharing

HomeVault can keep your inventory in step across your devices and share it with people you trust. It's **end-to-end encrypted**: items, photos and attributes are encrypted on your device before upload, and the server only ever stores scrambled data.

Sharing needs a free [Supabase](https://supabase.com) project, which handles sign-in and stores the encrypted data. You own it, so nobody else hosts your data. Setup takes about 10 minutes and is done once.

## How the security works

| What | Where it lives |
| --- | --- |
| Your inventory (items, categories, photos) | Encrypted on your device with the **vault key** (AES-256-GCM) before upload. The server stores only ciphertext. |
| The vault key | Never sent to the server in readable form. Each member's copy is encrypted with **their own passphrase** (PBKDF2-SHA256, 600,000 rounds). |
| Your passphrase | Never leaves your device. Nobody can reset it. |
| Recovery key | Shown once when you create the vault. It's the vault key itself, so it can unlock everything. Keep it offline or in a password manager. |
| Invite links | Contain a one-time secret in the part after `#`, which browsers never send to servers. Each link works once and expires in 7 days. |
| Sign-in | Email plus a one-time code. Your account has no password to leak. |

Each encrypted record is also tied to its own vault and ID, so the server can't swap one record's data into another. Row-level security on the server limits every row and file to that vault's members. Both are covered by tests in `supabase/tests/` and `src/lib/__tests__/sync.test.ts`.

**What the server can see:** members' email addresses, who belongs to which vault, roughly how many items and photos exist and their sizes, and when records were changed. It **cannot** see names, serial numbers, prices, locations, notes, attributes, categories or photos.

**Limitations to know about**
- Removing a member stops them downloading anything new, effective immediately. A copy already on their device stays there, and they still technically know the vault key. If someone leaves on bad terms, create a fresh vault and invite the others again.
- Conflicts resolve by "latest change wins", per item, using each device's clock. A device with a badly wrong clock can win or lose edits unexpectedly.
- Forget your passphrase *and* lose your recovery key, and the data can't be recovered, by design. Another member can invite you again, though.

## One-time setup

### 1. Create a Supabase project
1. Sign up at [supabase.com](https://supabase.com) and click **New project**.
2. Give it a name (e.g. `homevault`), choose a region near you, and let it generate a database password. You won't need that password for HomeVault, but save it in your password manager anyway.

### 2. Create the database tables
1. In the project, open **SQL Editor**, then **New query**.
2. Paste the whole of [`supabase/schema.sql`](../supabase/schema.sql) and click **Run**. It should end with "Success. No rows returned".

### 3. Turn on sign-in codes
HomeVault signs people in with a 6-digit code (not a magic link, which doesn't work well with home-screen apps). Supabase's built-in email sender can't use customized templates, so first connect your own email account. Gmail works and is free.

**a. Create a Gmail app password**
1. Your Google account needs 2-Step Verification turned on (Google Account → Security).
2. Go to Google Account → Security → **App passwords**, create one (e.g. named "Supabase"), and copy the 16-character password.

**b. Connect it to Supabase**
1. In Supabase, open **Authentication** and find the **SMTP settings** (direct link: `https://supabase.com/dashboard/project/_/auth/smtp`). Turn on custom SMTP and enter:
   - Host: `smtp.gmail.com` · Port: `465`
   - Username: your Gmail address · Password: the app password
   - Sender email: your Gmail address · Sender name: `HomeVault`
2. Make sure **Email** is enabled under **Authentication → Sign In / Providers** (`.../auth/providers`).

**c. Put the code in the emails**
Open the email templates (`https://supabase.com/dashboard/project/_/auth/templates`). In **both** **Magic Link** and **Confirm signup**, set the subject to `Your HomeVault code` and the body to:
```html
<h2>Your HomeVault sign-in code</h2>
<p>Enter this code in HomeVault: <strong>{{ .Token }}</strong></p>
<p>If you didn't try to sign in, you can ignore this email.</p>
```

Gmail allows about 500 emails a day, which is plenty for a household. The dashboard menus move around, so if a menu name differs, the `/_/` links above go straight to each page (the `_` means "your project").

### 4. Connect the app
1. In Supabase, open **Project Settings → API Keys** (or **Data API**) and copy:
   - the **Project URL** (`https://xxxx.supabase.co`)
   - the **anon** / **publishable** key. This key is meant to be public; the security rules above are what protect your data.
2. In GitHub, open this repository's **Settings → Secrets and variables → Actions → Variables** tab and add two **repository variables**:
   - `SUPABASE_URL`: the Project URL
   - `SUPABASE_ANON_KEY`: the anon/publishable key
3. Go to **Actions → Test & deploy → Run workflow**. After about a minute, **Settings → Sync & sharing** in the app lets you sign in.

For local development, put the same values in a `.env.local` file (git-ignored):
```
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

## Using it

**Create the vault (first device):** go to Settings → Sync & sharing, sign in with your email, and choose a vault passphrase. Everything on this device is encrypted and uploaded. **Save the recovery key** it shows you.

**Add your other devices:** sign in with the same email, then enter your vault passphrase. You can either merge that device's items or replace them with the vault's.

**Invite someone:** go to Sync & sharing → **Invite someone** and send the link privately, for example in a text message. They open it, sign in with *their* email, and choose *their own* passphrase.

**Forgot your passphrase:** on the unlock screen, tap "Use your recovery key" and set a new passphrase.

**Lost or shared device:** on that device, use **Disconnect & erase this device**. As the vault owner you can also remove a member from the Members list.
