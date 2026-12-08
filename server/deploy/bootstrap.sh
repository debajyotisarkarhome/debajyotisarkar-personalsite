#!/usr/bin/env bash
# One-time server setup for the dsnotes API. Idempotent — safe to re-run.
# The server owner runs this once, with sudo available:
#   bash server/deploy/bootstrap.sh
# It does NOT ship application code (CI does that) and does NOT set the
# password (you do that after the first deploy — see the printed next steps).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"

echo "==> 1/6  Node.js 20"
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" != "20" ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
else
  echo "    node $(node -v) already present"
fi

echo "==> 2/6  dsnotes service user"
if ! id dsnotes >/dev/null 2>&1; then
  sudo useradd --system --no-create-home --shell /usr/sbin/nologin dsnotes
else
  echo "    user dsnotes already exists"
fi

echo "==> 3/6  directories"
sudo mkdir -p /opt/dsnotes /var/lib/dsnotes /etc/dsnotes
sudo chown -R dsnotes:dsnotes /var/lib/dsnotes
sudo chmod 750 /var/lib/dsnotes

echo "==> 4/6  environment file"
if [ ! -f /etc/dsnotes/dsnotes.env ]; then
  sudo tee /etc/dsnotes/dsnotes.env >/dev/null <<'EOF'
DB_PATH=/var/lib/dsnotes/notes.db
PORT=3001
NODE_ENV=production
EOF
  sudo chmod 640 /etc/dsnotes/dsnotes.env
  echo "    wrote /etc/dsnotes/dsnotes.env"
else
  echo "    /etc/dsnotes/dsnotes.env already present (left unchanged)"
fi

echo "==> 5/6  systemd unit"
sudo cp "$HERE/dsnotes.service" /etc/systemd/system/dsnotes.service
sudo systemctl daemon-reload
sudo systemctl enable dsnotes
echo "    enabled dsnotes.service (not started yet — needs code + password)"

echo "==> 6/6  nginx /api reverse proxy"
SNIP=/etc/nginx/snippets/dsnotes-api.conf
sudo mkdir -p /etc/nginx/snippets
sudo tee "$SNIP" >/dev/null <<'EOF'
# Proxy the notes API to the local dsnotes service.
location /api/ {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
EOF

# SPA fallback so hard GETs / refreshes of the client-side /notes route serve
# index.html instead of 404ing. Scoped to /notes so it never touches the
# existing `location /` for static files.
SPA=/etc/nginx/snippets/dsnotes-spa.conf
sudo tee "$SPA" >/dev/null <<'EOF'
# Serve the SPA entry point for the client-side /notes route and its sub-paths.
location /notes {
    try_files $uri /index.html;
}
EOF

SITE="$(grep -rl 'server_name[^;]*debajyotisarkar' /etc/nginx/sites-available 2>/dev/null | head -n1 || true)"
if [ -z "$SITE" ]; then
  echo "    could not find the nginx site for debajyotisarkar."
  echo "    Snippets written to $SNIP and $SPA — add these lines inside your HTTPS (443) server block:"
  echo "        include snippets/dsnotes-api.conf;"
  echo "        include snippets/dsnotes-spa.conf;"
elif grep -q 'dsnotes-api.conf' "$SITE"; then
  echo "    includes already present in $SITE"
else
  sudo cp "$SITE" "$SITE.dsnotes.bak"
  # Insert both includes right after the server_name line of the 443 server block.
  sudo awk '
    /listen[^;]*443/ { in443 = 1 }
    { print }
    in443 && /server_name/ && !done {
      print "    include snippets/dsnotes-api.conf;"
      print "    include snippets/dsnotes-spa.conf;"
      done = 1; in443 = 0
    }
  ' "$SITE.dsnotes.bak" | sudo tee "$SITE" >/dev/null
  if sudo nginx -t; then
    sudo systemctl reload nginx
    echo "    added /api + /notes includes to $SITE and reloaded nginx (backup: $SITE.dsnotes.bak)"
  else
    echo "    nginx config test FAILED — restoring original, no changes applied."
    sudo cp "$SITE.dsnotes.bak" "$SITE"
    echo "    Add these into the 443 server block by hand:"
    echo "        include snippets/dsnotes-api.conf;"
    echo "        include snippets/dsnotes-spa.conf;"
  fi
fi

cat <<'NEXT'

==> Bootstrap complete.

Next steps (in order):
  1. Deploy the code: push to main (GitHub Actions ships server/ to /opt/dsnotes
     and restarts the service). Or re-run the Deploy workflow.
  2. Set the notes password (run once, after the code is deployed):
        cd /opt/dsnotes
        sudo -u dsnotes --preserve-env=DB_PATH env DB_PATH=/var/lib/dsnotes/notes.db npm run set-password
  3. Restart the service so it picks up the password:
        sudo systemctl restart dsnotes
  4. Check it:  curl -s https://debajyotisarkar.online/api/health
NEXT
