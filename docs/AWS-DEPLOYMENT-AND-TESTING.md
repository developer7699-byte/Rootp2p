# FundFusion AWS Deployment and Testing Guide (Step-by-Step)

This guide explains how to deploy FundFusion on AWS from scratch, onboard your client as Admin using their real email, and test every Wallet and P2P transaction.

No advanced cloud experience is required. Follow each step in order.

---

## 1. Plain-English Overview of What You Are Deploying

FundFusion has **4 parts**:

1. **Frontend (`web/`)** — The website screens (Customer, Merchant, Admin). You build this into static HTML/JS/CSS files and host them on **Amazon S3 + CloudFront** (fast, cheap, HTTPS).
2. **Backend API (`api/`)** — The main NestJS server. It handles login, balances, P2P orders, BSC Mainnet deposits/withdrawals, and background jobs.
3. **Rooter Engine (`engine/`)** — The Python + headless Chrome service that handles gift card purchases. It runs in Docker next to the API.
4. **Database (`postgres`)** — PostgreSQL 16. It stores all users, ledger entries, orders, and audit logs.

The **Backend API**, **Rooter Engine**, and **Postgres Database** all run together inside Docker on **one AWS EC2 server**.

```mermaid
flowchart LR
  User["User Browser"] -->|"https://app.yourdomain.com"| CF["CloudFront (HTTPS + CDN)"]
  CF -->|"Reads static files"| S3["S3 Bucket (web/dist)"]
  User -->|"https://api.yourdomain.com"| Caddy["EC2 Port 443 (Caddy HTTPS)"]

  subgraph EC2["One EC2 Server (Docker Compose)"]
    Caddy -->|"Forwards traffic"| API["api container (:3001)"]
    API -->|"Reads / writes data"| DB["postgres container (:5432)"]
    API -->|"Private HTTP (:8000)"| Engine["engine container (Rooter)"]
    Engine -->|"Sends order updates"| API
  end
```

### Estimated Monthly Cost

- **Minimum server (`t3.medium`, 4 GB RAM):** ~\$41–\$43/month in Mumbai (`ap-south-1`), or ~\$38–\$40/month in US East (`us-east-1`).
- **Recommended server (`t3.large`, 8 GB RAM):** ~\$74–\$76/month in Mumbai, or ~\$69–\$71/month in US East.
- S3 + CloudFront stay near **\$0/month** during early traffic (CloudFront includes 1 TB/month free).

---

## 2. Checklist: Accounts and Keys You Need Before Starting

Prepare these items first:

1. **AWS Account** (with billing enabled).
2. **A Domain Name** (for example `yourdomain.com`) with access to its DNS settings (Cloudflare, GoDaddy, Namecheap, or Route 53).
   - You will use `app.yourdomain.com` for the website.
   - You will use `api.yourdomain.com` for the API server.
3. **Resend Account** (<https://resend.com>, free tier):
   - Add and verify a sending domain (for example `mail.yourdomain.com`) in Resend so login OTP emails reach real user inboxes.
   - Copy your `RESEND_API_KEY`.
4. **NodeReal Account** (<https://nodereal.io>, free tier or paid for higher RPS):
   - Create a **BSC Mainnet** app (Chain ID `56`).
   - Copy both the **HTTPS URL** (`BSC_RPC_HTTP_URL`) and the **WSS WebSocket URL** (`BSC_RPC_WS_URL`).
5. **BSC Mainnet Wallet Info**:
   - Generate a **fresh** `BSC_HD_SEED` (12/24-word mnemonic) dedicated to mainnet. **Never reuse your testnet seed.**
   - `USDT_CONTRACT_ADDRESS`: `0x55d398326f99059fF775485246999027B3197955` (official BEP-20 USDT / Binance-Peg BSC-USD on BSC Mainnet — double-check on <https://bscscan.com>).
   - Fund the **Gas wallet** with real **BNB** for sweep gas, and the **Hot wallet** with real **BNB** (withdrawal gas) + **BEP-20 USDT** (if paying withdrawals before deposits sweep in).
6. **Optional — Google OAuth Client ID**:
   - Only needed if you want "Continue with Google" login.
7. **Tools on Your Laptop**:
   - `git`, `node` + `npm`, `aws` CLI (for uploading `web/` to S3), and an SSH client (Terminal on Mac/Linux).

---

## 3. Step-by-Step Deployment

### Step 1: Push the `prod` Branch from Your Laptop

The `prod` branch already includes `api/Dockerfile`, `docker-compose.prod.yml`, `Caddyfile`, `.dockerignore`, and `engine/.dockerignore`.

1. On your laptop, push `prod` to GitHub/GitLab:
   ```bash
   git checkout prod
   git push -u origin prod
   ```

---

### Step 2: Create the EC2 Server in AWS Console

Pick the AWS region closest to your users (for India, choose **Asia Pacific (Mumbai) `ap-south-1`**).

1. Open **AWS Console** -> search **EC2** -> click **Launch instance**.
2. **Name:** `fundfusion-prod`.
3. **OS Image (AMI):** Keep **Ubuntu Server 26.04 LTS (HVM), SSD Volume Type** and make sure **64-bit (x86)** is selected (not Arm).
4. **Instance type:** Choose **`t3.medium`** (2 vCPU, 4 GB RAM) to start, or **`t3.large`** (8 GB RAM) for extra headroom.
5. **Key pair (login):** Click **Create new key pair** -> name it `fundfusion-ec2` -> type `RSA` -> format `.pem` -> click **Create key pair**. Save the downloaded `fundfusion-ec2.pem` file safely.
6. **Network settings (Firewall / Security Group):**
   - Check **Allow SSH traffic from** -> change `Anywhere` to **My IP** (only your laptop can SSH).
   - Check **Allow HTTPS traffic from the internet** (port `443`).
   - Check **Allow HTTP traffic from the internet** (port `80`).
   - **Do NOT open ports `5432`, `3001`, or `8000`.** Keep them private inside the server.
7. **Configure storage:** Change size from `8 GiB` to **`40 GiB`**, type **`gp3`**.
8. Click **Launch instance**.

#### Attach a Static IP (Elastic IP)

EC2 IP addresses change if you stop/start the server unless you attach an Elastic IP.

1. In EC2 left menu, click **Elastic IPs** -> **Allocate Elastic IP address** -> **Allocate**.
2. Select the new IP -> **Actions** -> **Associate Elastic IP address**.
3. Pick your `fundfusion-prod` instance -> click **Associate**.
4. Copy this Elastic IP (example: `13.232.10.25`).

---

### Step 3: Point Your API Domain to EC2

Open your domain registrar or DNS provider (Cloudflare, Namecheap, Route 53, etc.) and add this DNS record:

- **Type:** `A`
- **Name / Host:** `api` (makes `api.yourdomain.com`)
- **Value / Points to:** `<YOUR_EC2_ELASTIC_IP>`
- **Proxy status (if using Cloudflare):** Set to **DNS Only (grey cloud)** so Caddy can create your SSL certificate and handle WebSockets directly.

Wait 1–2 minutes for DNS to update.

---

### Step 4: Connect to EC2 and Install Docker

Open Terminal on your laptop:

1. Restrict permissions on your key file (required by SSH):
   ```bash
   chmod 400 ~/Downloads/fundfusion-ec2.pem
   ```
2. Connect to your EC2 server:
   ```bash
   ssh -i ~/Downloads/fundfusion-ec2.pem ubuntu@<YOUR_EC2_ELASTIC_IP>
   ```
   Type `yes` when asked to trust the fingerprint.
3. Once inside EC2, add a **2 GB swap file** (protects `t3.medium` from running out of memory when headless Chrome runs):
   ```bash
   sudo fallocate -l 2G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```
4. Install Docker and Git:
   ```bash
   sudo apt-get update
   sudo apt-get install -y ca-certificates curl git
   sudo install -m 0755 -d /etc/apt/keyrings
   sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   sudo chmod a+r /etc/apt/keyrings/docker.asc
   sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
   Types: deb
   URIs: https://download.docker.com/linux/ubuntu
   Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
   Components: stable
   Architectures: $(dpkg --print-architecture)
   Signed-By: /etc/apt/keyrings/docker.asc
   EOF
   sudo apt-get update
   sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   sudo usermod -aG docker "$USER"
   ```
5. Log out (`exit`) and SSH back in (`ssh -i ... ubuntu@<YOUR_EC2_ELASTIC_IP>`) so Docker works without `sudo`.

---

### Step 5: Download the `prod` Code and Create Secret Files on EC2

1. Clone only the `prod` branch into `/opt/fundfusion`:
   ```bash
   sudo mkdir -p /opt/fundfusion
   sudo chown "$USER":"$USER" /opt/fundfusion
   git clone --branch prod --single-branch <YOUR_REPO_URL> /opt/fundfusion
   cd /opt/fundfusion
   ```
   *(If your repo is private, use a GitHub Personal Access Token or deploy key when cloning.)*

2. Generate the random passwords and encryption keys you need right on EC2 (save the printed values in a password manager):
   ```bash
   echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
   echo "JWT_ACCESS_SECRET=$(openssl rand -hex 32)"
   echo "JWT_REFRESH_SECRET=$(openssl rand -hex 32)"
   echo "GIFTCARD_ENCRYPTION_KEYS=k1:$(openssl rand -base64 32)"
   echo "GIFTCARD_FINGERPRINT_KEY=$(openssl rand -base64 32)"
   echo "ROOTER_WEBSITE_SECRET=$(openssl rand -hex 24)"
   echo "ROOTER_ADMIN_SECRET=$(openssl rand -hex 24)"
   echo "ROOTER_WEBHOOK_SECRET=$(openssl rand -hex 24)"
   python3 -c "import secrets, base64; print('VOUCHER_ENCRYPTION_KEY=' + base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())"
   ```

3. Create `/opt/fundfusion/.env` (used by Docker Compose for Postgres and Caddy):
   ```bash
   cat > /opt/fundfusion/.env <<'EOF'
   API_DOMAIN=api.yourdomain.com
   POSTGRES_USER=fundfusion
   POSTGRES_PASSWORD=<PASTE_POSTGRES_PASSWORD>
   POSTGRES_DB=fundfusion_prod
   EOF
   ```

4. Create `/opt/fundfusion/api/.env.prod` (backend settings):
   ```bash
   cat > /opt/fundfusion/api/.env.prod <<'EOF'
   NODE_ENV=production
   PORT=3001
   WEB_ORIGIN=https://app.yourdomain.com
   TRUST_PROXY_HOPS=1

   DATABASE_URL=postgresql://fundfusion:<PASTE_POSTGRES_PASSWORD>@postgres:5432/fundfusion_prod

   JWT_ACCESS_SECRET=<PASTE_JWT_ACCESS_SECRET>
   JWT_REFRESH_SECRET=<PASTE_JWT_REFRESH_SECRET>
   JWT_ACCESS_TTL=15m
   JWT_REFRESH_TTL=7d

   JOBS_ENABLED=true

   GIFTCARD_ENCRYPTION_KEYS=<PASTE_GIFTCARD_ENCRYPTION_KEYS>
   GIFTCARD_FINGERPRINT_KEY=<PASTE_GIFTCARD_FINGERPRINT_KEY>

   # BSC Mainnet (NodeReal) — BOTH flags below are required for chain 56
   BSC_CHAIN_ID=56
   BSC_ALLOW_MAINNET=true
   BSC_RPC_HTTP_URL=<PASTE_NODEREAL_MAINNET_HTTP_URL>
   BSC_RPC_WS_URL=<PASTE_NODEREAL_MAINNET_WSS_URL>
   BSC_HD_SEED="<PASTE_FRESH_MAINNET_MNEMONIC>"
   USDT_CONTRACT_ADDRESS=0x55d398326f99059fF775485246999027B3197955

   # Email (Resend)
   RESEND_API_KEY=<PASTE_RESEND_API_KEY>
   MAIL_FROM="FundFusion <noreply@mail.yourdomain.com>"

   # Optional Google Sign-In (uncomment if you have a Google Client ID)
   # GOOGLE_CLIENT_ID=<PASTE_GOOGLE_CLIENT_ID>

   # Private connection to Rooter engine container
   ROOTER_BASE_URL=http://engine:8000
   ROOTER_WEBSITE_SECRET=<PASTE_ROOTER_WEBSITE_SECRET>
   ROOTER_ADMIN_SECRET=<PASTE_ROOTER_ADMIN_SECRET>
   ROOTER_WEBHOOK_SECRET=<PASTE_ROOTER_WEBHOOK_SECRET>
   STORE_CALLBACK_URL=http://api:3001/api/internal/fulfillment/order-callback

   # Recharge (stays on sandbox until live release gate passes)
   A1TOPUP_TOKEN=<PASTE_A1TOPUP_TOKEN_OR_LEAVE_EMPTY>
   A1TOPUP_BASE_URL=https://business.a1topup.com/sandbox

   # Operator detection and plan lists. A SECOND host with its own
   # credentials — the recharge token does not authenticate against it.
   # Left empty the API falls back to the vendor's published sandbox, which
   # answers sample plans for free; nothing breaks, the plans are just
   # samples. Pointing the base URL at /planapi bills per hit.
   A1PLAN_USERNAME=<PASTE_A1PLAN_USERNAME_OR_LEAVE_EMPTY>
   A1PLAN_PWD=<PASTE_A1PLAN_PWD_OR_LEAVE_EMPTY>
   A1PLAN_BASE_URL=https://a1planapi.com/sandbox_api
   # Hours a plan list is held before the vendor is asked again.
   A1PLAN_CACHE_HOURS=2
   EOF
   ```
   - **Important:** Do **not** add `OTP_STATIC_DEV`. The API refuses to start in production if it is set.
   - **Important:** Verify your `MAIL_FROM` domain in Resend, or Resend will block sending OTPs to your client's email.

5. Create `/opt/fundfusion/engine/.env.prod` (Rooter engine settings):
   ```bash
   cat > /opt/fundfusion/engine/.env.prod <<'EOF'
   ROOTER_BASE_URL=https://shop.rooter.gg
   DRY_RUN=true
   STRICT_TOPUP_MANUAL_REVIEW=false

   WEBSITE_API_SECRET=<PASTE_SAME_ROOTER_WEBSITE_SECRET>
   ADMIN_API_SECRET=<PASTE_SAME_ROOTER_ADMIN_SECRET>
   WEBHOOK_SIGNING_SECRET=<PASTE_SAME_ROOTER_WEBHOOK_SECRET>
   VOUCHER_ENCRYPTION_KEY=<PASTE_VOUCHER_ENCRYPTION_KEY>

   ALLOWED_WEBHOOK_HOSTS=api
   ADMIN_ALERT_WEBHOOK_URL=http://api:3001/api/internal/fulfillment/admin-alert

   ENABLE_TELEGRAM_BOT=false
   DATA_DIR=/app/data
   MAX_ACCOUNTS=3
   BROWSER_PACE_MULTIPLIER=2.5
   API_HOST=0.0.0.0
   API_PORT=8000
   EOF
   ```

   `MAX_ACCOUNTS` sets both the number of Rooter account slots and the number of
   purchases that run in parallel — one worker per slot. Each worker holds its own
   Chromium context, so match it to the instance: a 2GB box handles `3`. Orders
   beyond that wait in the queue (up to 3 minutes) instead of fighting for RAM.
   Note that the dedicated reserve slot exists only at `5`.

   `BROWSER_PACE_MULTIPLIER` is the one line to change if gift card orders keep
   landing in `MANUAL_REVIEW`. Every wait in the browser bot was tuned on a
   developer laptop; this stretches all of them — page loads, clicks and the
   post-payment receipt window — by one factor. `2.5` suits a `t3.small` or
   smaller. Raise it toward `5.0` on a loaded box, lower it toward `1.0` on a
   fast one. Successful orders are unaffected: the bot still stops polling the
   moment the voucher code appears.

---

### Step 6: Start Postgres, Create Tables (Migrations), and Start All Containers

1. Start only the database first and wait until it says `healthy`:
   ```bash
   cd /opt/fundfusion
   docker compose --env-file .env -f docker-compose.prod.yml up -d --wait postgres
   ```
2. Create all database tables using Drizzle migrations (replace `<PASTE_POSTGRES_PASSWORD>`):
   ```bash
   docker run --rm --network fundfusion_default \
     -v /opt/fundfusion:/app -w /app \
     -e DATABASE_URL="postgresql://fundfusion:<PASTE_POSTGRES_PASSWORD>@postgres:5432/fundfusion_prod" \
     node:22-alpine sh -c "npm ci --workspace=api --include-workspace-root && cd api && npx drizzle-kit migrate"
   ```
   Wait until you see migrations finish without errors.
3. Build and start `engine`, `api`, and `caddy` (the first build takes ~3–5 minutes because Chromium installs inside `engine`):
   ```bash
   docker compose --env-file .env -f docker-compose.prod.yml up -d --build
   ```
4. Check that all 4 containers are running:
   ```bash
   docker compose -f docker-compose.prod.yml ps
   ```
5. Check the API logs to make sure Postgres and the blockchain watcher connected cleanly:
   ```bash
   docker logs --tail 50 fundfusion-api
   ```
   Look for `PostgreSQL connected.` and no crash loops.
6. Test the public HTTPS URL from your laptop:
   ```bash
   curl https://api.yourdomain.com/api/health
   ```
   You should see `{"success":true,"data":{"service":"... API","status":"ok"}}`.
   Check that Swagger docs are hidden in production:
   ```bash
   curl -i https://api.yourdomain.com/api/docs
   ```
   You should see `HTTP/2 404`.

---

### Step 7: Create S3 Bucket and Upload Frontend (`web/`)

Do this step on your **laptop** (inside your FundFusion project folder on the `prod` branch).

1. Build the static frontend pointing to your live API domain:
   ```bash
   git checkout prod
   npm ci --workspace=web --include-workspace-root
   VITE_API_URL=https://api.yourdomain.com/api/v1 npm run build --workspace web
   ```
   This creates the built files inside `web/dist/`.

2. Open **AWS Console** -> search **S3** -> click **Create bucket**:
   - **Bucket name:** Pick a unique name like `fundfusion-prod-web`.
   - **AWS Region:** Same region as EC2 (e.g., `ap-south-1`).
   - **Block Public Access:** Keep **Block all public access** checked (ON). CloudFront will access it privately.
   - Click **Create bucket**.

3. Upload `web/dist/` to S3 using AWS CLI from your laptop:
   ```bash
   aws s3 sync web/dist/ s3://fundfusion-prod-web/ --delete --exclude "index.html" --cache-control "public,max-age=31536000,immutable"
   aws s3 cp web/dist/index.html s3://fundfusion-prod-web/index.html --cache-control "no-cache,no-store,must-revalidate"
   ```

---

### Step 8: Create CloudFront (HTTPS Website for `app.yourdomain.com`)

1. **Create an SSL Certificate in `us-east-1` (required by CloudFront):**
   - In AWS Console top-right region selector, switch to **US East (N. Virginia) `us-east-1`**.
   - Search **Certificate Manager (ACM)** -> **Request a certificate** -> **Request a public certificate**.
   - Domain name: `app.yourdomain.com` -> DNS validation -> **Request**.
   - Open the certificate -> copy the **CNAME name** and **CNAME value** -> add that CNAME record in your DNS provider. Wait a few minutes until status says **Issued**.

2. **Create the CloudFront Distribution:**
   - Search **CloudFront** -> **Create distribution**.
   - **Origin domain:** Select your `fundfusion-prod-web` S3 bucket.
   - **Origin access:** Select **Origin access control settings (recommended)** -> click **Create new OAC** -> **Create**. *(You will copy the bucket policy after creating the distribution.)*
   - **Viewer protocol policy:** Select **Redirect HTTP to HTTPS**.
   - **Web Application Firewall (WAF):** Choose **Do not enable security protections** (unless you want extra WAF cost).
   - **Default root object:** Type `index.html`.
   - **Alternate domain name (CNAME):** Add `app.yourdomain.com`.
   - **Custom SSL certificate:** Select your issued `app.yourdomain.com` ACM certificate.
   - Click **Create distribution**.

3. **Apply the S3 Bucket Policy:**
   - On the new CloudFront distribution banner at the top, click **Copy policy**.
   - Open **S3** -> `fundfusion-prod-web` -> **Permissions** -> **Bucket policy** -> **Edit** -> paste and **Save changes**.

4. **Fix Page Refresh on React Routes (Very Important):**
   - Open your CloudFront distribution -> **Error pages** tab -> **Create custom error response**:
     - HTTP error code: `403` -> Customize error response: **Yes** -> Response page path: `/index.html` -> HTTP Response code: `200` -> **Create**.
   - Repeat once more for HTTP error code `404`:
     - HTTP error code: `404` -> Customize error response: **Yes** -> Response page path: `/index.html` -> HTTP Response code: `200` -> **Create**.

5. **Point `app.yourdomain.com` DNS to CloudFront:**
   - Copy the **Distribution domain name** (example: `d12345abcdef.cloudfront.net`).
   - In your DNS provider, create a `CNAME` record:
     - **Name:** `app`
     - **Value:** `d12345abcdef.cloudfront.net`
   - Wait 2–5 minutes and open `https://app.yourdomain.com` in your browser.

6. *(Only if using Google Sign-In)*: In Google Cloud Console -> Credentials -> your OAuth Client ID -> add `https://app.yourdomain.com` under **Authorized JavaScript origins**.

---

### Step 9: Set Up Daily Automatic Database Backups

Because PostgreSQL runs on EC2, back up the database to a private S3 bucket every night.

1. In **S3**, create a private bucket named `fundfusion-db-backups` (keep **Block all public access** ON, enable **Bucket Versioning**).
2. In **IAM**, create a Role for **EC2** with permission to `s3:PutObject` on `arn:aws:s3:::fundfusion-db-backups/*`, and attach it to your `fundfusion-prod` EC2 instance (**Actions -> Security -> Modify IAM role**).
3. Install AWS CLI on EC2 (if not installed yet):
   ```bash
   sudo snap install aws-cli --classic
   ```
4. On EC2, open crontab (`crontab -e`) and add this line (runs every night at 02:00 UTC):
   ```bash
   0 2 * * * docker exec fundfusion-postgres pg_dump -U fundfusion -Fc fundfusion_prod | gzip > /tmp/db-$(date +\%F).dump.gz && aws s3 cp /tmp/db-$(date +\%F).dump.gz s3://fundfusion-db-backups/postgres/ && rm -f /tmp/db-$(date +\%F).dump.gz
   ```

---

## 4. Onboard Your Client as Admin (`SUPER_ADMIN`) with Their Real Email

For security, there is **no button or API** to make someone a `SUPER_ADMIN`. You seed the role table once, the client signs up normally, and you attach `SUPER_ADMIN` in Postgres.

### Step 4.1 Seed Roles and Default Platform Settings (Once)

On EC2:

1. Temporarily add `ALLOW_SEED=true` to `/opt/fundfusion/api/.env.prod`:
   ```bash
   echo "ALLOW_SEED=true" >> /opt/fundfusion/api/.env.prod
   cd /opt/fundfusion && docker compose --env-file .env -f docker-compose.prod.yml up -d api
   ```
2. Call the seed endpoint once:
   ```bash
   curl -X POST https://api.yourdomain.com/api/v1/admin/seed
   ```
   You should get HTTP `200/201` with `{"success":true,...}`. Because `BSC_CHAIN_ID=56` and `BSC_ALLOW_MAINNET=true` are set in `api/.env.prod`, this seeds the `BSC_MAINNET` row in `blockchain_network` automatically.
3. **Immediately remove `ALLOW_SEED=true`** and restart `api`:
   ```bash
   sed -i '/^ALLOW_SEED=/d' /opt/fundfusion/api/.env.prod
   docker compose --env-file .env -f docker-compose.prod.yml up -d api
   ```

### Step 4.2 Client Creates Their Account

Ask your client to do the following in their browser:

1. Open `https://app.yourdomain.com/register`.
2. Enter their **real email** (e.g., `client@company.com`), display name, and password -> submit.
3. Check their email inbox for the 6-digit OTP code and enter it on `/verify-otp`.
4. On the **Authenticator Setup** screen (`/enrol`), scan the QR code (or copy the secret) into Google Authenticator / Authy / 1Password, and confirm the 6-digit code.

### Step 4.3 Grant `SUPER_ADMIN` to the Client's Email

On EC2, run this SQL command (replace `client@company.com` with their exact email):

```bash
docker exec -i fundfusion-postgres psql -U fundfusion -d fundfusion_prod <<'SQL'
INSERT INTO user_role (user_id, role_id)
SELECT u.id, r.id
FROM "user" u, role r
WHERE lower(u.email) = lower('client@company.com')
  AND r.name = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;

SELECT u.email, r.name AS role
FROM "user" u
JOIN user_role ur ON ur.user_id = u.id
JOIN role r ON r.id = ur.role_id
WHERE lower(u.email) = lower('client@company.com');
SQL
```

Confirm the output prints `client@company.com | SUPER_ADMIN`.

### Step 4.4 Client Verifies Admin Panel

1. Client clicks **Log out** in the web app, then logs back in at `https://app.yourdomain.com/login` (they will receive a fresh email OTP).
2. They will automatically land on `https://app.yourdomain.com/admin/dashboard`.

---

## 5. Production Testing Guide (Wallet + P2P)

To test P2P trades cleanly, you need **3 accounts**:
1. **Admin** (your client's `SUPER_ADMIN` account).
2. **Customer** (register with a real email, e.g., `you+customer@gmail.com`, verify OTP, enroll TOTP).
3. **Merchant** (register with a second email, e.g., `you+merchant@gmail.com`, verify OTP, enroll TOTP).

> **Tip:** Open **Customer** in Chrome normal window, **Merchant** in an Incognito window (or separate Chrome profile), and **Admin** in a third profile/browser so sessions do not overwrite each other.

### Step 5.1 Make the Second Account a Merchant

1. Sign in as the **Merchant** user in the Merchant browser window.
2. Open Browser DevTools (`F12` -> Console) and copy the access token:
   ```js
   localStorage.getItem('nx.access')
   ```
3. Run this command from your laptop (paste the token) to open their Merchant Desk:
   ```bash
   curl -X POST https://api.yourdomain.com/api/v1/p2p/merchant/desk \
     -H "Authorization: Bearer <PASTE_MERCHANT_TOKEN>" \
     -H "Content-Type: application/json" \
     -d '{"deskName":"Test Pilot Desk"}'
   ```
4. In the Merchant browser, log out and log back in -> they will land on `/merchant/dashboard`.

### Step 5.2 Quick Pre-Test Checks

1. **Lower withdrawal cooldown for fast testing:**
   - By default, a new withdrawal wallet address must wait **24 hours** before first withdrawal.
   - Sign in as **Admin** -> go to `/admin/settings` -> set `withdrawal.addressCooldownHours` to `0` (enter reason `"production QA test"`).
   - **Remember to change it back to `24` after testing!**
2. **Check BSC Mainnet wallets:**
   - Confirm your **Gas wallet** holds real **BNB** and your **Hot wallet** holds both real **BNB** and **BEP-20 USDT** (withdrawals are paid out from the Hot wallet).
   - **Warning:** Mainnet uses real funds and irreversible transactions. Start your first smoke test with tiny amounts (for example `1`–`5` USDT).

---

### Step 5.3 Test All Wallet Transactions

> **Important Note:** In the sidebar, **Withdraw** (`/customer/wallet/withdraw`) is the live on-chain withdrawal flow. Do **not** use `/customer/wallet/send` (that older prototype route is disabled and returns `404`).

#### Test W1: Deposit Address & On-Chain USDT Deposit (Customer & Merchant)
1. In **Customer** browser -> open **Wallet -> Deposit** (`/customer/wallet/deposit`). Copy the BSC Mainnet deposit address (`0x...`).
2. In **Merchant** browser -> open **Wallet** (`/merchant/wallet`). Copy their BSC Mainnet deposit address (`0x...`).
3. Using MetaMask on **BSC Mainnet (Chain ID 56)**, send a small test amount of real BEP-20 USDT (e.g., `2` USDT for a smoke test, or your chosen test amount) to the Customer address and Merchant address.
4. Wait **~45–60 seconds** for finality. Refresh the Wallet screen:
   - **Expected:** Both Customer and Merchant show the credited **Available** USDT, and a `DEPOSIT` row appears in `/customer/transactions`.

#### Test W2: Automatic Sweep to Hot Wallet
1. Wait up to **5 minutes** for the background `sweeps` job to run (only deposits above `wallet.sweepThresholdUsdt` are swept).
2. Check both deposit addresses on <https://bscscan.com>:
   - **Expected:** Each swept deposit address USDT balance drops to `0`, and the Hot wallet's USDT balance increases accordingly. User available balances in the app stay unchanged.

#### Test W3: Bank / UPI Payment Methods
1. In **Customer** browser -> open **Profile** (`/customer/profile`) or **Payment Methods**.
2. Add a UPI ID (e.g., `customer@okaxis`) or bank account details. Set it as default.
3. In **Merchant** browser -> open **Payment Methods** (`/merchant/payment-methods`) and add a UPI ID (e.g., `merchant@okicici`).
   - **Expected:** Both save cleanly and appear when creating or accepting P2P orders.

#### Test W4: Withdrawal Allowlist + Request + Admin Approval (On-Chain Payout)
1. In **Customer** browser -> open **Wallet -> Withdraw** (`/customer/wallet/withdraw`).
2. Add your MetaMask `0x...` address to the **Allowlist**.
3. Request a withdrawal of **`20` USDT** and enter your 6-digit TOTP code from your Authenticator app.
   - **Expected:** Customer balance changes to **Available: `130.00`**, **Locked: `20.00`**.
4. In **Admin** browser -> open **Withdrawals** (`/admin/withdrawals`).
5. Find the `20` USDT withdrawal and click **Approve** (enter reason if asked).
   - **Expected:** `api` broadcasts the BEP-20 transfer from the Hot wallet to your MetaMask address. Status becomes `SENT` with a BSC Mainnet Tx hash, `Locked` becomes `0`, and MetaMask receives `20` USDT.

#### Test W5: Admin Withdrawal Rejection
1. In **Customer** browser -> request another withdrawal of **`5` USDT** with TOTP.
2. In **Admin** browser -> open **Withdrawals** -> click **Reject** with a reason.
   - **Expected:** Status becomes `REJECTED`, and `5` USDT returns from **Locked** back to **Available** (`130.00`).

---

### Step 5.4 Test All P2P Transactions

#### Test P1: P2P SELL (Customer Sells `100` USDT -> Receives INR)
1. **Customer** (`/customer/sell`):
   - Enter `100` USDT -> get quote -> select saved UPI/Bank payee -> enter TOTP -> click **Confirm Sell**.
   - **Expected:** Order status is `AWAITING_MERCHANT`. Customer **Available** drops from `130` to `30`; **Locked** becomes `100`.
2. **Merchant** (`/merchant/available-orders`):
   - The new `100` USDT sell order appears automatically (via WebSocket). Click **Accept Order**.
   - **Expected:** Order status becomes `ACCEPTED`. Merchant **Available** drops from `150` to `50`; **Bonded** becomes `100`.
3. **Merchant** (`/merchant/orders/:id`):
   - View the Customer's frozen UPI/Bank details. Simulate sending INR, type a test UTR (e.g., `UTR1234567890`), and click **Submit UTR**.
   - **Expected:** Order status becomes `PAYMENT_SUBMITTED`.
4. **Customer** (`/customer/orders/:id`):
   - Verify the UTR shown on screen and click **Confirm Receipt** (enter TOTP if prompted).
   - **Expected:** Order status becomes `COMPLETED`.
   - **Balance check:**
     - Customer `Locked` `100` clears (Available stays `30`).
     - Merchant receives net USDT (`97.00` if default 3% fee applies) + their `100` bond returns (`Available: 147.00`, `Bonded: 0`).
     - Platform Revenue in `/admin/dashboard` increases by `3.00` USDT.

#### Test P2: P2P BUY (Customer Buys `20` USDT -> Pays INR)
1. **Customer** (`/customer/buy`):
   - Enter `20` USDT -> get quote -> confirm order with TOTP.
   - **Expected:** Order status is `AWAITING_MERCHANT`.
2. **Merchant** (`/merchant/available-orders`):
   - Click **Accept Order**.
   - **Expected:** Order becomes `ACCEPTED`. Merchant `20` USDT moves from **Available** to **Bonded**, and Merchant's default payee attaches to the order.
3. **Customer** (`/customer/orders/:id`):
   - View Merchant's UPI/Bank details, enter a test UTR (e.g., `UTR9876543210`), and click **Submit UTR**.
   - **Expected:** Order becomes `PAYMENT_SUBMITTED`.
4. **Merchant** (`/merchant/orders/:id`):
   - Confirm receipt -> **Expected:** Order becomes `COMPLETED`. Customer **Available** rises by `20` (`30` -> `50`), Merchant **Bonded** clears (`147` -> `127` + bond settled).

#### Test P3: Order Dispute & Admin Resolution
1. Create a small P2P Sell or Buy order (e.g., `10` USDT) and have **Merchant** accept it.
2. Raise a dispute from the order screen (or wait for the order timer to expire so it auto-escalates to `DISPUTED`).
3. In **Admin** browser -> open **Disputes** (`/admin/disputes`):
   - Open the disputed order and resolve it (`RELEASE` or `REFUND`) with a typed reason.
   - **Expected:** Locked/bonded funds settle cleanly to the chosen party, and the resolution is recorded in `/admin/audit-logs`.

#### Test P4: Ledger, Custody, and Reconciliation Check
1. In **Admin** browser, inspect:
   - `/admin/dashboard` (totals & revenue)
   - `/admin/ledger` (every debit/credit journal balances to zero)
   - `/admin/wallets` (custody vs ledger check)
   - `/admin/audit-logs` (every admin action has an actor and reason)
2. On EC2, check the daily reconciliation / custody logs:
   ```bash
   docker logs fundfusion-api | grep -iE "reconcil|drift"
   ```
   - `unbalancedJournals` must be `0`.
3. **Restore `withdrawal.addressCooldownHours` back to `24`** in `/admin/settings`.

---

## 6. How to Deploy Future Code Updates

Whenever you push new tested code into the `prod` branch:

1. **Update backend on EC2:**
   ```bash
   ssh -i ~/Downloads/fundfusion-ec2.pem ubuntu@<YOUR_EC2_ELASTIC_IP>
   cd /opt/fundfusion
   git pull --ff-only origin prod

   # Run this ONLY if new SQL files were added under api/drizzle/:
   docker run --rm --network fundfusion_default \
     -v /opt/fundfusion:/app -w /app \
     -e DATABASE_URL="postgresql://fundfusion:<PASTE_POSTGRES_PASSWORD>@postgres:5432/fundfusion_prod" \
     node:22-alpine sh -c "npm ci --workspace=api --include-workspace-root && cd api && npx drizzle-kit migrate"

   docker compose --env-file .env -f docker-compose.prod.yml up -d --build
   ```
2. **Update frontend on S3 + CloudFront (from your laptop):**
   ```bash
   git checkout prod && git pull origin prod
   npm ci --workspace=web --include-workspace-root
   VITE_API_URL=https://api.yourdomain.com/api/v1 npm run build --workspace web
   aws s3 sync web/dist/ s3://fundfusion-prod-web/ --delete --exclude "index.html" --cache-control "public,max-age=31536000,immutable"
   aws s3 cp web/dist/index.html s3://fundfusion-prod-web/index.html --cache-control "no-cache,no-store,must-revalidate"
   aws cloudfront create-invalidation --distribution-id <YOUR_CLOUDFRONT_DIST_ID> --paths "/index.html"
   ```

---

## 7. Troubleshooting Quick Reference

| Problem | Likely Cause & Fix |
|---|---|
| **Login OTP email never arrives** | `MAIL_FROM` is missing or domain is not verified in Resend (`api/src/auth/v1/email.module.ts`). Check `docker logs fundfusion-api \| grep -i email`. |
| **Browser shows `403`/`404` on page refresh** | Missing CloudFront **Custom Error Responses** mapping `403` and `404` -> `/index.html` (`200`). Re-check Step 8.4. |
| **Browser shows CORS error** | `WEB_ORIGIN` in `api/.env.prod` must match the exact browser URL (`https://app.yourdomain.com`, no trailing `/`). |
| **Deposit never credits** | Check `JOBS_ENABLED=true` in `api/.env.prod`, valid NodeReal mainnet `BSC_RPC_WS_URL`, `BSC_CHAIN_ID=56`, `BSC_ALLOW_MAINNET=true`, and wait for finality (~45s). |
| **Withdrawal stays in `APPROVED`** | Hot wallet needs BNB for gas or BEP-20 USDT, or `JOBS_ENABLED` is not `true`. Check `docker logs fundfusion-api`. |
| **Users get `429 Too Many Requests` at once** | `TRUST_PROXY_HOPS` is `0` behind Caddy. Ensure `TRUST_PROXY_HOPS=1` in `api/.env.prod`. |
| **Gift card orders keep landing in `MANUAL_REVIEW`** | The box renders shop.rooter.gg slower than the bot's tuned waits allow, so the receipt is still blank when the poll gives up. Raise `BROWSER_PACE_MULTIPLIER` in `engine/.env.prod` (try `2.5`, up to `5.0`) and restart the engine. Check `docker logs fundfusion-engine` and the order's final screenshot first — a genuinely failed payment is a different problem. |
| **Gift card orders park (`QUEUED_PAUSED`)** | Rooter shop account session is not imported yet or expired. Keep `DRY_RUN=true` until fresh Rooter sessions are imported ([docs/RUNBOOK.md](RUNBOOK.md)). |
