"""Single-writer Podman deployment. No implicit volume creation or anonymous pulls."""
import fcntl
import json
import os
from pathlib import Path
from contextlib import contextmanager
import re
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def run(*args, capture=True):
    if not capture:
        return subprocess.run(args, check=True)
    return subprocess.run(args, check=True, stdout=subprocess.PIPE,
                          text=True).stdout.strip()


def podman(*args):
    return run("podman", *args)


def inspect(kind, ref):
    return json.loads(podman(kind, "inspect", ref))[0]


name = os.getenv("DONTPAD_NAME", "dontpad")
project = name + "-web"
volume = os.getenv("DONTPAD_VOLUME", "dontpad_yjs_data")
port = os.getenv("DONTPAD_PORT", "8080")
legacy = os.getenv("DONTPAD_LEGACY_PORT")
image = os.getenv("IMAGE", "")
require(all(re.fullmatch(r"[a-z0-9][a-z0-9_-]*", s) for s in (name, volume)), "Nome ou volume inválido")
require((name == "dontpad") == (volume == "dontpad_yjs_data"),
        "Use outro nome e outro volume juntos para uma instância paralela")
for value in [port] + ([legacy] if legacy else []):
    require(value.isdigit() and 0 < int(value) < 65536, "Porta inválida")
require(port != legacy, "Portas repetidas")
compose = ["podman-compose", "--env-file", "/dev/null", "-p", project, "-f", "docker-compose.yml"]
if legacy:
    compose += ["-f", "deploy/legacy-port.yml"]


@contextmanager
def deployment_lock():
    # Serialize the preflight, activation and verification across Make invocations.
    state = Path(os.getenv("XDG_RUNTIME_DIR") or (Path.home() / ".local/state")) / "dontpad"
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (state / "deployment.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def current():
    if subprocess.run(["podman", "container", "exists", name]).returncode:
        return None
    item = inspect("container", name)
    require(item["Config"]["Labels"].get("io.podman.compose.project") == project,
            "Contêiner de outro projeto")
    return item


def check_volume():
    path = Path(inspect("volume", volume)["Mountpoint"])
    for file in ("yjs-data/CURRENT", "document-locks.json", "document-metadata.json"):
        require((path / file).is_file() and (path / file).stat().st_size,
                f"Volume incompleto, falta {file}")
    return path


def mounted(item, path):
    return any(m.get("Name") == volume and Path(m["Source"]) == path
               and m["Destination"] == "/usr/src/app/db" and m["RW"]
               for m in item["Mounts"])


def matches(item, path, extra_port):
    expected = {"80/tcp": port}
    if extra_port:
        expected["8081/tcp"] = extra_port
    ports = item["HostConfig"]["PortBindings"]
    return (item["State"]["Running"] and len(ports) == len(expected)
            and all(ports.get(key) == [{"HostIp": "127.0.0.1", "HostPort": p}]
                    for key, p in expected.items())
            and mounted(item, path))


def check_http(api_port, http_port):
    for _ in range(20):
        try:
            with urlopen("http://127.0.0.1:" + api_port + "/api/health", timeout=2) as response:
                if json.load(response) != {"status": "ok"}:
                    raise ValueError()
            with urlopen("http://127.0.0.1:" + http_port + "/", timeout=2) as response:
                if b'id="app"' in response.read():
                    break
        except (URLError, OSError, ValueError):
            pass
        time.sleep(0.5)
    else:
        raise SystemExit("API ou SPA indisponível. Consulte make logs")


def status(expected_id=None):
    item = current()
    extra_port = legacy
    if item and not expected_id and not extra_port:
        bindings = item["HostConfig"]["PortBindings"].get("8081/tcp")
        if bindings:
            extra_port = bindings[0]["HostPort"]
    require(item and matches(item, check_volume(), extra_port), "Estado, portas ou montagem divergentes")
    require(not expected_id or item["Image"] == expected_id, "Imagem ativa divergente")
    require(podman("ps", "--filter", "volume=" + volume, "--format", "{{.Names}}") == name,
            "O contêiner deve ser o único usuário do volume")
    check_http(port, port)
    if extra_port:
        check_http(extra_port, port)
    labels = item["Config"]["Labels"]
    print("Imagem", item["ImageName"], item["Image"])
    print("Revisão", labels.get("org.opencontainers.image.revision"), item.get("ImageDigest") or "")
    print(podman("port", name))
    print("API e SPA OK. Volume", volume, "em /usr/src/app/db (RW)")


def stop():
    if current():
        podman("stop", "--time", "35", name)
        podman("rm", name)


def deploy(ref):
    from dotenv import dotenv_values
    path = check_volume()
    secret = os.environ.get("DOCUMENTS_MASTER_PASSWORD") or dotenv_values(
        os.getenv("DONTPAD_ENV_FILE", ".env"), interpolate=False
    ).get("DOCUMENTS_MASTER_PASSWORD")
    require(secret and secret.strip(), "Defina DOCUMENTS_MASTER_PASSWORD")
    expected = inspect("image", ref)["Id"]
    users = podman("ps", "--filter", "volume=" + volume, "--format", "{{.Names}}")
    require(users in ("", name), "Outro contêiner usa este volume")
    item = current()
    require(not item or mounted(item, path), "A montagem ativa difere do volume solicitado")
    if item and item["Image"] == expected and matches(item, path, legacy) and (
            "DOCUMENTS_MASTER_PASSWORD=" + secret in item["Config"]["Env"]):
        status(expected)
        return
    # Bare environment key in Compose keeps the value out of argv and logs.
    os.environ.update(DONTPAD_IMAGE=ref, DOCUMENTS_MASTER_PASSWORD=secret)
    stop()
    try:
        run(*compose, "up", "-d", capture=False)
        status(expected)
    except (subprocess.CalledProcessError, SystemExit):
        # Never leave an unverified server in front of an unexpected database.
        if current():
            subprocess.run(["podman", "stop", "--time", "35", name], check=True)
        raise


def rollback_legacy():
    import yaml
    from dotenv import dotenv_values

    manifest = Path(os.getenv("LEGACY_COMPOSE", "")).resolve()
    require(manifest.is_file() and name == "dontpad", "Indique o manifesto anterior em LEGACY_COMPOSE")
    config = yaml.safe_load(manifest.read_text())
    services = config["services"]
    require(set(services) == {"backend", "frontend"} and "yjs_data" in config["volumes"]
            and not config["volumes"]["yjs_data"]
            and services["backend"].get("volumes") == ["yjs_data:/usr/src/app/db"]
            and not services["frontend"].get("volumes"), "Montagem legada inesperada")
    ids = {}
    for service, spec in services.items():
        ref = spec["image"]
        require(spec["container_name"] == "dontpad_" + service
                and re.fullmatch(r"[\w./-]+/dontpad-" + service + r"@sha256:[a-f0-9]{64}", ref),
                "Exija nomes originais e as duas imagens por digest")
        ids[service] = inspect("image", ref)["Id"]
    files = services["backend"].get("env_file", [])
    require(len(files) == 1 and (dotenv_values(manifest.parent / files[0], interpolate=False)
                                .get("DOCUMENTS_MASTER_PASSWORD") or "").strip(),
            "Credencial da stack anterior indisponível")
    path = check_volume()
    require(podman("ps", "--filter", "volume=" + volume, "--format", "{{.Names}}") in ("", name),
            "Volume ocupado")
    stop()
    require(not podman("ps", "-q", "--filter", "volume=" + volume), "Volume ocupado")
    run("podman-compose", "-p", "dontpad", "-f", str(manifest), "up", "-d", capture=False)
    for service, expected in ids.items():
        item = inspect("container", "dontpad_" + service)
        require(item["State"]["Running"] and item["Image"] == expected, "Imagem legada divergente")
        if service == "backend":
            require(mounted(item, path), "Montagem legada divergente")
    check_http("1234", "8080")
    print("Stack anterior validada no volume", volume)


def main(action):
    if action == "run":
        version = os.getenv("VERSION", "")
        if re.fullmatch(r"sha256:[a-f0-9]{64}", version):
            suffix = "@" + version
        else:
            require(re.fullmatch(r"v?\d+\.\d+\.\d+(-rc\.[1-9]\d*)?", version),
                    "Use VERSION=X.Y.Z, X.Y.Z-rc.N ou sha256:…")
            suffix = ":v" + version.lstrip("v")
        ref = os.environ["IMAGE_REGISTRY"] + "/dontpad" + suffix
        podman("pull", ref)
        deploy(ref)
    elif action == "run-local":
        deploy(image)
    elif action == "init-data":
        inspect("image", image)
        # volume create fails on an existing volume. Never pass --ignore.
        podman("volume", "create", volume)
        run("podman", "run", "--pull=never", "--rm", "--network", "none",
            "-v", volume + ":/usr/src/app/db:rw", image, "init", capture=False)
        check_volume()
    elif action == "rollback-legacy":
        rollback_legacy()
    elif action == "status":
        status()
    elif action == "stop":
        stop()
    elif action == "logs":
        require(current(), "Contêiner ausente")
        run("podman", "logs", "-f", name, capture=False)


if __name__ == "__main__":
    try:
        if sys.argv[1] in ("run", "run-local", "stop", "init-data", "rollback-legacy"):
            with deployment_lock():
                main(sys.argv[1])
        else:
            main(sys.argv[1])
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
