set -eu
# Creates or updates one login role per service. Each role owns its own database, and no other
# role (except the admin) can connect to it. Passwords come from Key Vault through env vars.
for s in $SERVICES; do
  pw_var="PW_$(echo "$s" | tr '[:lower:]' '[:upper:]')"
  pw="$(printenv "$pw_var")"
  psql -v ON_ERROR_STOP=1 -d postgres \
    -v role="svc_$s" -v db="cpagent_$s" -v pw="$pw" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'role')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role') \gexec
ALTER ROLE :"role" WITH LOGIN PASSWORD :'pw';
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT :"role" TO CURRENT_USER;
ALTER DATABASE :"db" OWNER TO :"role";
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE :"db" TO :"role";
SQL
  echo "set up svc_$s"
done
