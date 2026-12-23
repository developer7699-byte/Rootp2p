#!/usr/bin/env bash
# Runs the fulfillment engine natively with a VISIBLE browser so you can watch
# exactly where Rooter interrupts a checkout.
#
# The Docker engine must be stopped first: two engines sharing one Rooter login
# would allocate the same account twice and double-spend real money.
set -euo pipefail
cd "$(dirname "$0")"

DATA_DIR="$(pwd)/.data-local"
SESSIONS_DIR="$DATA_DIR/sessions"

if docker ps --format '{{.Names}}' | grep -q '^fundfusion-engine$'; then
  echo "Stopping the containerised engine first (only one may run at a time)..."
  docker compose -f ../docker-compose.yml stop engine
fi

# Refresh the local copy of sessions + database from the container volume, so a
# watch run starts from the same state the real engine is in.
if [ "${REFRESH_DATA:-1}" = "1" ]; then
  echo "Copying sessions + database out of the container volume..."
  mkdir -p "$DATA_DIR"
  docker cp fundfusion-engine:/app/data/. "$DATA_DIR/" >/dev/null
fi

# The database stores absolute CONTAINER paths for each account's session file.
# Point them at this local copy; only the local database is touched.
.venv/bin/python - "$DATA_DIR" <<'PY'
import pathlib, sqlite3, sys
data_dir = pathlib.Path(sys.argv[1])
db = data_dir / "fulfillment.db"
con = sqlite3.connect(db)
rows = con.execute("SELECT id, session_path FROM accounts").fetchall()
fixed = 0
for acc_id, path in rows:
    local = str(data_dir / "sessions" / pathlib.PurePosixPath(path).name)
    if path != local:
        con.execute("UPDATE accounts SET session_path=? WHERE id=?", (local, acc_id))
        fixed += 1
con.commit()
con.close()
print(f"Rewrote {fixed} account session path(s) to {data_dir/'sessions'}")
PY

export HEADLESS=false                       # <- the browser window you want to see
export DATA_DIR SESSIONS_DIR
export DATABASE_URL="sqlite+aiosqlite:///$DATA_DIR/fulfillment.db"
export API_PORT=8001                        # same port the Nest API already calls
export PORT=8001

echo
echo "Engine starting on :8001 with a VISIBLE browser. Ctrl-C to stop."
echo "When finished:  docker compose up -d engine"
echo
exec .venv/bin/python -m monitor_bot.run
