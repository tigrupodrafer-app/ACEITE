#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

if [[ ${1:-} != --publish || $# != 2 || ! $2 =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Uso: bash publicar-firebird-v2.sh --publish SHA_COMPLETO' >&2
  exit 2
fi

revision=$2
name=api-firebird-empresa
stage="api-firebird-empresa-v2-check-$$"
backup="api-firebird-empresa-anterior-$(date +%Y%m%d%H%M%S)-$$"
image="api-firebird-empresa:v2-${revision:0:7}"
temp=$(mktemp -d)
switched=0
finished=0

cleanup() {
  status=$?
  trap - EXIT
  docker rm -f "$stage" >/dev/null 2>&1 || true
  if (( switched && !finished )); then
    echo 'Publicação interrompida. Restaurando o contêiner anterior.' >&2
    docker rm -f "$name" >/dev/null 2>&1 || true
    if ! docker rename "$backup" "$name" || ! docker start "$name" >/dev/null; then
      echo "Reversão requer intervenção. Contêiner anterior: $backup" >&2
      status=1
    fi
  fi
  rm -rf -- "$temp"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

state=$(docker inspect -f '{{.State.Running}}|{{.Config.Image}}|{{.HostConfig.NetworkMode}}|{{.HostConfig.RestartPolicy.Name}}|{{.HostConfig.ReadonlyRootfs}}|{{len .Mounts}}|{{.Config.WorkingDir}}' "$name")
if [[ $state != 'true|api-firebird-empresa:0.1|host|unless-stopped|false|0|/usr/src/app' ]]; then
  echo 'A configuração ativa diverge da configuração verificada. Publicação interrompida.' >&2
  exit 1
fi

# Prevent overlapping publish processes.
exec 9>/run/lock/drafer-firebird-v2.lock
flock -n 9

mkdir "$temp/build"
docker cp "$name:/usr/src/app/index.js" "$temp/build/index.js"
base="https://raw.githubusercontent.com/tigrupodrafer-app/ACEITE/$revision/integrations/firebird"
for file in aceite-v2-source.cjs delivery-v2.cjs probe-vps-snapshot.cjs; do
  curl --fail --silent --show-error --location "$base/$file" -o "$temp/build/$file"
done

docker exec -i "$name" node -e '
const fs = require("node:fs");
const source = fs.readFileSync(0,"utf8");
const marker = "require(\x27./rotas_pedido\x27)(app, pool);";
const auth = source.indexOf("chaveConfere(req.header");
if (source.split(marker).length !== 2 || auth < 0 || auth > source.indexOf(marker) ||
    source.includes("registerAcceptanceV2") || !/process\.env\.(?:API_PORT|PORT)\b/.test(source)) {
  console.error("Index ativo sem o registro, a autenticação ou a configuração de porta esperada.");
  process.exit(1);
}
process.stdout.write(source.replace(marker, marker +
  "\nrequire(\x27./aceite-v2-source.cjs\x27).registerAcceptanceV2(app, pool);"));
' < "$temp/build/index.js" > "$temp/build/index.new.js"
mv "$temp/build/index.new.js" "$temp/build/index.js"

docker inspect -f '{{json .Config.Env}}' "$name" |
  docker exec -i "$name" node -e '
const env = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
if (env.some(entry => !/^[A-Za-z_][A-Za-z0-9_]*=[^\r\n]*$/.test(entry)) ||
    !env.some(entry => /^API_KEY=.+/.test(entry))) {
  console.error("Configuração de ambiente incompatível com a clonagem via env-file.");
  process.exit(1);
}
process.stdout.write(env.join("\n") + "\n");
' > "$temp/runtime.env"

cat > "$temp/build/Dockerfile" <<'DOCKERFILE'
FROM api-firebird-empresa:0.1
COPY index.js aceite-v2-source.cjs delivery-v2.cjs probe-vps-snapshot.cjs /usr/src/app/
RUN node --check index.js && node --check aceite-v2-source.cjs && node --check delivery-v2.cjs && node --check probe-vps-snapshot.cjs
DOCKERFILE
docker build -t "$image" "$temp/build"

verify() {
  local container=$1 port=$2
  docker exec "$container" node -e '
const base = "http://127.0.0.1:" + process.argv[1];
const key = process.env.API_KEY;
const get = (path, headers = {}) => fetch(base + path, {
  headers, redirect: "error", signal: AbortSignal.timeout(10000)
});
async function main() {
  let health;
  for (let i = 0; i < 12; i++) {
    try { const r = await get("/health"); if (r.ok) { health = await r.json(); break; } }
    catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (health?.bancoVerificado !== true) throw Error("Healthcheck Firebird falhou");
  const url = "/api/v2/pedido/350980/aceite";
  if ((await get(url)).status !== 401) throw Error("Rota V2 sem o bloqueio esperado");
  for (const [number, total, delivery, observations] of [
    [350980, 551.41, "PRINCIPAL_AGUARDANDO_CONFIRMACAO", "SEM_REGISTRO_NA_CHAVE"],
    [345218, 3531.58, "VINCULADO_AO_PEDIDO", "LOCALIZADA"]
  ]) {
    const r = await get("/api/v2/pedido/" + number + "/aceite", {"x-api-key": key});
    if (!r.ok) throw Error("Consulta V2 retornou HTTP " + r.status);
    const x = await r.json();
    if (x.pedido?.PEDIDO !== number || x.validacao?.totalPedido !== total ||
        x.validacao?.itensConferem !== true || x.validacao?.parcelasConferem !== true ||
        x.validacao?.aptoParaAceite !== false || x.enderecoEntrega?.status !== delivery ||
        x.observacoes?.status !== observations || x.metadados?.transacao?.mesmaTransacao !== true ||
        !Array.isArray(x.pcp?.especificacoes) || !x.pcp.especificacoes.length) {
      throw Error("Resposta V2 fora do contrato para o pedido " + number);
    }
    console.log("Pedido " + number + ": HTTP 200, contrato V2 conferido");
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
' "$port"
}

stage_port=''
for candidate in {13006..13014} {13016..13025}; do
  listeners=$(ss -H -ltn "( sport = :$candidate )")
  if [[ -z $listeners ]]; then
    stage_port=$candidate
    break
  fi
done
if [[ -z $stage_port ]]; then
  echo 'Nenhuma porta temporária livre. Nenhum serviço foi alterado.' >&2
  exit 1
fi
echo "Validando a rota V2 na porta temporária $stage_port."
docker run -d --name "$stage" --network host --env-file "$temp/runtime.env" \
  -e "API_PORT=$stage_port" -e "PORT=$stage_port" "$image" >/dev/null
verify "$stage" "$stage_port"
docker rm -f "$stage" >/dev/null

# Keep the original container and its configuration available for rollback.
docker rename "$name" "$backup"
switched=1
docker stop "$backup" >/dev/null
docker run -d --name "$name" --network host --restart unless-stopped \
  --env-file "$temp/runtime.env" -e API_PORT=13005 -e PORT=13005 "$image" >/dev/null
verify "$name" 13005
finished=1
echo "Rota V2 publicada na porta 13005. Contêiner anterior preservado: $backup"
