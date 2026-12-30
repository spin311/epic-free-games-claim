#!/bin/sh
# The page controls a Firefox with signed-in stores. A website open in the same browser could connect to it,
# as WebSockets aren't bound to their own site, so nginx refuses requests that come from another site.

set -eu

# In nginx's server block, and written anew on each start by 10-nginx.sh.
CONF=/var/tmp/nginx/listen.conf

cat >> "$CONF" <<'EOF'
set $guard_from "";
set $guard_refused "";
if ($http_origin) { set $guard_refused "yes"; }
if ($http_origin ~* "^https?://([^/]+)$") { set $guard_from $1; }
if ($guard_from = $http_host) { set $guard_refused ""; }
if ($guard_refused) { return 403; }
error_page 403 @guard;
location @guard {
	default_type text/plain;
	return 403 "Refused: another website asked for this page, or it was opened by a domain name without a password. See the guide's 'Open it from other devices'.\n";
}
EOF

# A website's own domain name can be pointed at this machine. With a password that gets it nothing.
if ! is-bool-val-true "${WEB_AUTHENTICATION:-0}"; then
    cat >> "$CONF" <<'EOF'
if ($http_host !~* "^([0-9.]+|\[[0-9a-f:]+\]|[a-z0-9_-]+|[a-z0-9_.-]+\.(local|localhost|lan|internal|home\.arpa))(:[0-9]+)?$") { return 403; }
EOF
fi
