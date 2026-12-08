#!/usr/bin/env bash
set -euo pipefail

release_sha="${1:?release SHA is required}"
archive_path="/tmp/churnshield-${release_sha}.tar.gz"
release_dir="/opt/churnshield/releases/${release_sha}"
current_dir="/opt/churnshield/current"
current_env="${current_dir}/infra/hostinger/.env"
previous_release="$(readlink -f "${current_dir}" 2>/dev/null || true)"

rollback_previous_release() {
  if [[ -n "${previous_release}" && -d "${previous_release}/infra/hostinger" ]]; then
    echo "Attempting application rollback to previous release: ${previous_release}"
    if (
      cd "${previous_release}/infra/hostinger" &&
      docker compose -p deployment --env-file .env build chatpilot whatsapp-bot &&
      docker compose -p deployment --env-file .env up -d --no-deps whatsapp-bot chatpilot caddy
    ); then
      echo "Previous application release restored. Database migrations are not automatically reversed."
    else
      echo "Automatic application rollback failed; operator intervention is required." >&2
    fi
  else
    echo "No previous release is available for automatic application rollback." >&2
  fi
}

if [[ ! "${release_sha}" =~ ^[0-9a-f]{7,40}$ ]]; then
  echo "Invalid release SHA" >&2
  exit 2
fi

if [[ ! -f "${archive_path}" ]]; then
  echo "Release archive was not uploaded: ${archive_path}" >&2
  exit 3
fi

if [[ ! -f "${current_env}" ]]; then
  echo "Production environment file is missing: ${current_env}" >&2
  exit 4
fi

if [[ ! -d "${release_dir}" ]]; then
  temp_release="${release_dir}.tmp.$"
  cleanup_temp_release() { rm -rf "${temp_release}"; }
  trap cleanup_temp_release EXIT
  install -d -m 755 "${temp_release}"
  tar -xzf "${archive_path}" -C "${temp_release}"
  [[ -f "${temp_release}/scripts/deploy-vps.sh" ]] || {
    echo "Release archive is incomplete" >&2
    exit 5
  }
  mv "${temp_release}" "${release_dir}"
  trap - EXIT
fi

install -m 600 "${current_env}" "${release_dir}/infra/hostinger/.env"
cd "${release_dir}/infra/hostinger"

docker compose -p deployment --env-file .env config --quiet
docker run --rm \
  -v "${PWD}/Caddyfile:/etc/caddy/Caddyfile:ro" \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile
docker compose -p deployment --env-file .env build chatpilot whatsapp-bot
# Refuse to change running services or the database if required credentials are missing.
docker compose -p deployment --env-file .env run --rm --no-deps --entrypoint node chatpilot -e 'const required=["chatPilot_API_KEY","ADMIN_SECRET","JWT_SECRET","JWT_REFRESH_SECRET","DATA_ENCRYPTION_KEY","WHATSAPP_SESSION_ENCRYPTION_KEY","OTP_HASH_SECRET"];const missing=required.filter(k=>!process.env[k]);const strong=["DATA_ENCRYPTION_KEY","WHATSAPP_SESSION_ENCRYPTION_KEY","OTP_HASH_SECRET"];const weak=strong.filter(k=>(process.env[k]||"").length<32);const signing=["JWT_SECRET","JWT_REFRESH_SECRET","DATA_ENCRYPTION_KEY","WHATSAPP_SESSION_ENCRYPTION_KEY","OTP_HASH_SECRET"].map(k=>process.env[k]).filter(Boolean);const duplicated=new Set(signing).size!==signing.length;if(missing.length||weak.length||duplicated){if(missing.length)console.error("Missing required configuration: "+missing.join(", "));if(weak.length)console.error("Secrets must be at least 32 characters: "+weak.join(", "));if(duplicated)console.error("JWT, OTP and data-encryption secrets must be distinct.");process.exit(1)}'
docker compose -p deployment --env-file .env run --rm --no-deps chatpilot npx prisma migrate deploy

docker compose -p deployment --env-file .env up -d --no-deps whatsapp-bot
bot_healthy=0
for _ in $(seq 1 30); do
  if docker exec whatsapp-bot wget -q -O /dev/null http://127.0.0.1:3001/api/v1/; then
    bot_healthy=1
    break
  fi
  sleep 2
done
if [[ "${bot_healthy}" -ne 1 ]]; then
  docker logs --tail=150 whatsapp-bot
  rollback_previous_release
  exit 10
fi

docker compose -p deployment --env-file .env up -d --no-deps chatpilot
api_healthy=0
for _ in $(seq 1 30); do
  if docker exec chatpilot wget -q -O /dev/null http://127.0.0.1:3000/api/v1/; then
    api_healthy=1
    break
  fi
  sleep 2
done
if [[ "${api_healthy}" -ne 1 ]]; then
  docker logs --tail=150 chatpilot
  rollback_previous_release
  exit 11
fi

# Verify authenticated API-to-gateway communication without exposing session data.
if ! docker exec chatpilot node -e 'fetch("http://whatsapp-bot:3001/api/v1/whatsapp/health",{headers:{"chatpilot-api-key":process.env.chatPilot_API_KEY||""}}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))'; then
  echo "Authenticated ChatPilot-to-WB health check failed." >&2
  rollback_previous_release
  exit 12
fi
if ! docker compose -p deployment --env-file .env up -d --no-deps caddy; then
  echo "Caddy activation failed." >&2
  rollback_previous_release
  exit 13
fi

ln -sfn "${release_dir}" /opt/churnshield/current.next
mv -Tf /opt/churnshield/current.next "${current_dir}"
rm -f "${archive_path}"

echo "Active release: $(readlink -f "${current_dir}")"
docker inspect -f '{{.Name}} {{.State.Status}} {{.State.StartedAt}}' chatpilot whatsapp-bot caddy
