import argparse
import base64
import copy
import datetime
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import struct
import tarfile
import urllib.error
import urllib.parse
import urllib.request

PLUGIN_ROOT = Path(__file__).resolve().parents[1]
PACKAGE_SCHEMA = "liyanlabs.plugin-package/2"
METADATA_SCHEMA = "liyanlabs.plugin-metadata/1"
ADMISSION_SCHEMA = "liyanlabs.plugin-catalog-admission/1"
CLIENT_BUILD_SCHEMA = "liyanlabs.opensdl-client-build/1"
PLUGIN_SCHEMA_VERSION = "1.0.0"
EXTENSION_SCHEMA_VERSION = "2.0.0"
EXTENSION_SCHEMA_ID = "https://liyanlabs.com/schemas/plugin-extension/2.0.0"
TOOLS_SCHEMA_ID = "liyanlabs.plugin-tools/1"
DEFAULT_BASE_URL = "https://storage.liyanlabs.com/liyanlabs-downloads/releases/plugins/opensdl"
TARGETS = frozenset({("darwin", "arm64"), ("darwin", "x64"), ("linux", "x64"), ("windows", "x64")})
METADATA_ROLES = frozenset({"author", "tool_catalog", "configuration", "icon"})
SHARED_ROLES = frozenset({"tool_catalog", "configuration", "icon", "skill", "resource"})
MAX_BINARY_BYTES = 256 << 20
MAX_MANIFEST_BYTES = 64 << 10
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
GIT_COMMIT_PATTERN = re.compile(r"^[0-9a-f]{40}$")
KEY_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
IDENTIFIER_PATTERN = r"(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
PLUGIN_VERSION_PATTERN = re.compile(
    rf"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-{IDENTIFIER_PATTERN}(?:\.{IDENTIFIER_PATTERN})*)?"
)

ED25519_PRIME = (1 << 255) - 19
ED25519_ORDER = (1 << 252) + 27742317777372353535851937790883648493
ED25519_CURVE_D = (-121665 * pow(121666, -1, ED25519_PRIME)) % ED25519_PRIME
ED25519_SQRT_M1 = pow(2, (ED25519_PRIME - 1) // 4, ED25519_PRIME)


def ed25519_recover_x(coord_y, sign_bit):
    if coord_y >= ED25519_PRIME:
        raise ValueError("invalid Ed25519 y coordinate")
    y_squared = (coord_y * coord_y) % ED25519_PRIME
    x_squared = ((y_squared - 1) * pow(ED25519_CURVE_D * y_squared + 1, -1, ED25519_PRIME)) % ED25519_PRIME
    if x_squared == 0:
        if sign_bit:
            raise ValueError("invalid Ed25519 sign bit for zero x")
        return 0
    coord_x = pow(x_squared, (ED25519_PRIME + 3) // 8, ED25519_PRIME)
    if (coord_x * coord_x - x_squared) % ED25519_PRIME != 0:
        coord_x = (coord_x * ED25519_SQRT_M1) % ED25519_PRIME
    if (coord_x * coord_x - x_squared) % ED25519_PRIME != 0:
        raise ValueError("point is not on Ed25519 curve")
    return ED25519_PRIME - coord_x if (coord_x & 1) != sign_bit else coord_x


def ed25519_base_point():
    base_y = (4 * pow(5, -1, ED25519_PRIME)) % ED25519_PRIME
    base_x = ed25519_recover_x(base_y, 0)
    return (base_x, base_y, 1, (base_x * base_y) % ED25519_PRIME)


ED25519_BASE = ed25519_base_point()
ED25519_IDENTITY = (0, 1, 1, 0)


def ed25519_point_add(left, right):
    left_x, left_y, left_z, left_t = left
    right_x, right_y, right_z, right_t = right
    prime = ED25519_PRIME
    term_a = ((left_y - left_x) * (right_y - right_x)) % prime
    term_b = ((left_y + left_x) * (right_y + right_x)) % prime
    term_c = (2 * left_t * right_t * ED25519_CURVE_D) % prime
    term_d = (2 * left_z * right_z) % prime
    term_e, term_f, term_g, term_h = (term_b - term_a) % prime, (term_d - term_c) % prime, (term_d + term_c) % prime, (term_b + term_a) % prime
    return ((term_e * term_f) % prime, (term_g * term_h) % prime, (term_f * term_g) % prime, (term_e * term_h) % prime)


def ed25519_scalar_mult(scalar, point):
    accumulator = ED25519_IDENTITY
    addend = point
    remaining = scalar
    while remaining > 0:
        if remaining & 1:
            accumulator = ed25519_point_add(accumulator, addend)
        addend = ed25519_point_add(addend, addend)
        remaining >>= 1
    return accumulator


def ed25519_encode_point(point):
    coord_x, coord_y, coord_z, coord_t = point
    del coord_t
    inv_z = pow(coord_z, -1, ED25519_PRIME)
    affine_x, affine_y = (coord_x * inv_z) % ED25519_PRIME, (coord_y * inv_z) % ED25519_PRIME
    return (affine_y | ((affine_x & 1) << 255)).to_bytes(32, "little")


def ed25519_decode_point(encoded):
    require(len(encoded) == 32, "Ed25519 point must be 32 bytes")
    raw_int = int.from_bytes(encoded, "little")
    sign_bit = raw_int >> 255
    coord_y = raw_int & ((1 << 255) - 1)
    coord_x = ed25519_recover_x(coord_y, sign_bit)
    return (coord_x, coord_y, 1, (coord_x * coord_y) % ED25519_PRIME)


def ed25519_expand_seed(seed):
    require(len(seed) == 32, "Ed25519 seed must be 32 bytes")
    expanded = hashlib.sha512(seed).digest()
    clamped = bytearray(expanded[:32])
    clamped[0] &= 248
    clamped[31] &= 127
    clamped[31] |= 64
    secret_scalar = int.from_bytes(clamped, "little")
    return secret_scalar, expanded[32:]


def ed25519_public_key(seed):
    secret_scalar, prefix = ed25519_expand_seed(seed)
    del prefix
    return ed25519_encode_point(ed25519_scalar_mult(secret_scalar, ED25519_BASE))


def ed25519_sign(seed, message):
    secret_scalar, prefix = ed25519_expand_seed(seed)
    public_key = ed25519_encode_point(ed25519_scalar_mult(secret_scalar, ED25519_BASE))
    nonce = int.from_bytes(hashlib.sha512(prefix + message).digest(), "little") % ED25519_ORDER
    commitment = ed25519_encode_point(ed25519_scalar_mult(nonce, ED25519_BASE))
    challenge = int.from_bytes(hashlib.sha512(commitment + public_key + message).digest(), "little") % ED25519_ORDER
    response_scalar = (nonce + challenge * secret_scalar) % ED25519_ORDER
    return commitment + response_scalar.to_bytes(32, "little")


def ed25519_verify(public_key, message, signature):
    if len(public_key) != 32 or len(signature) != 64:
        return False
    try:
        public_point = ed25519_decode_point(public_key)
        commitment_bytes = signature[:32]
        commitment_point = ed25519_decode_point(commitment_bytes)
    except ValueError:
        return False
    response_scalar = int.from_bytes(signature[32:], "little")
    if response_scalar >= ED25519_ORDER:
        return False
    challenge = int.from_bytes(hashlib.sha512(commitment_bytes + public_key + message).digest(), "little") % ED25519_ORDER
    left_point = ed25519_scalar_mult(response_scalar, ED25519_BASE)
    right_point = ed25519_point_add(commitment_point, ed25519_scalar_mult(challenge, public_point))
    return ed25519_encode_point(left_point) == ed25519_encode_point(right_point)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    for character, escape in (("<", "\\u003c"), (">", "\\u003e"), ("&", "\\u0026"), ("\u2028", "\\u2028"), ("\u2029", "\\u2029")):
        encoded = encoded.replace(character, escape)
    return encoded.encode("utf-8")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate_base_url(base_url):
    parsed = urllib.parse.urlsplit(base_url)
    require(
        parsed.scheme == "https" and bool(parsed.netloc) and parsed.username is None and parsed.password is None and not parsed.query and not parsed.fragment and not base_url.endswith("/"),
        f"invalid release storage base URL: {base_url}",
    )
    return base_url


def validate_api_origin(api_origin):
    parsed = urllib.parse.urlsplit(api_origin)
    allowed_scheme = parsed.scheme == "https" or (parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost", "::1"))
    require(
        allowed_scheme and bool(parsed.netloc) and parsed.username is None and parsed.password is None and parsed.path == "" and not parsed.query and not parsed.fragment and not api_origin.endswith("/"),
        f"invalid catalog API origin: {api_origin}",
    )
    return api_origin


def validate_relative_path(relative_path):
    require(
        bool(relative_path) and not Path(relative_path).is_absolute() and "\\" not in relative_path and all(part not in ("", ".", "..") for part in relative_path.split("/")),
        f"unsafe package path: {relative_path}",
    )


def normalize_program_path(program_path, platform):
    validate_relative_path(program_path)
    if platform == "windows":
        if program_path.lower().endswith(".exe"):
            return program_path
        return f"{program_path}.exe"
    require(not program_path.lower().endswith(".exe"), f"non-Windows entrypoint must not end with .exe: {program_path}")
    return program_path


def load_committed_author(plugin_root=PLUGIN_ROOT):
    author_path = Path(plugin_root) / "plugin.json"
    require(author_path.is_file(), f"missing plugin manifest at {author_path}")
    author = json.loads(author_path.read_bytes())
    validate_committed_author(author)
    return author


def validate_committed_author(author):
    require(isinstance(author, dict), "plugin.json must be a JSON object")
    plugin_key = author.get("name", "")
    declared_version = author.get("version", "")
    publisher = author.get("author", {}).get("name", "").strip()
    require(bool(plugin_key) and bool(publisher), "plugin.json must declare name and author.name")
    require(
        isinstance(declared_version, str) and 0 < len(declared_version) <= 128 and bool(PLUGIN_VERSION_PATTERN.fullmatch(declared_version)),
        f"invalid plugin version: {declared_version}",
    )
    extensions = author.get("extensions", {})
    require("com.liyanlabs" in extensions, "plugin.json must declare extensions.com.liyanlabs")
    extension = extensions["com.liyanlabs"]
    require("nativeRuntime" not in extension and extension.get("schema") == EXTENSION_SCHEMA_ID, "invalid com.liyanlabs extension schema")
    providers = extension.get("localProviders", [])
    require(len(providers) == 1, "expected exactly one localProvider declaration")
    provider = providers[0]
    require(
        provider.get("id") == "opensdl" and provider.get("provider") == "opensdl" and provider.get("protocol") == "plugin-provider/1" and provider.get("transport") == "stdio" and provider.get("connectionModes") == ["none"] and provider.get("toolCatalog") == "tools.json",
        "invalid OpenSDL localProvider declaration",
    )
    entrypoint = provider.get("entrypoint", {})
    require(bool(entrypoint.get("path")) and isinstance(entrypoint.get("args"), list) and bool(entrypoint.get("workingDirectory")), "invalid localProvider entrypoint declaration")
    cli_commands = extension.get("cli", [])
    require(len(cli_commands) == 1 and cli_commands[0].get("name") == "lab", "expected lab CLI declaration")
    require(bool(extension.get("icon")) and len(extension.get("skills", [])) >= 1, "plugin.json must declare icon and skills")
    modules = extension.get("clientModules", [])
    require(len(modules) == 2 and {module.get("platform") for module in modules} == {"web", "native"}, "plugin.json must declare web and native clientModules")


def resolve_version(override=None, plugin_root=PLUGIN_ROOT):
    author = load_committed_author(plugin_root)
    declared = author["version"]
    require(not override or override == declared, "version override must match committed plugin.json version")
    return declared


def collect_skill_files(plugin_root, extension):
    source_root = Path(plugin_root)
    collected = []
    for skill in extension.get("skills", []):
        skill_path = skill["path"]
        parts = skill_path.split("/")
        require(len(parts) == 3 and parts[0] == "skills" and parts[2] == "SKILL.md", f"invalid skill path: {skill_path}")
        skill_dir = source_root / "skills" / parts[1]
        require((source_root / skill_path).is_file(), f"missing declared skill file: {skill_path}")
        for entry in sorted(skill_dir.rglob("*")):
            if not entry.is_file() or "__pycache__" in entry.parts or entry.suffix == ".pyc":
                continue
            collected.append((entry.relative_to(source_root).as_posix(), entry.read_bytes()))
    return collected


def resolved_skills(extension):
    return [
        {"key": skill["path"].split("/")[1], "path": skill["path"], "purpose": skill["purpose"]}
        for skill in extension.get("skills", [])
    ]


def resolved_entrypoints(extension):
    return [
        {
            "capability": "local_provider",
            "key": provider["id"],
            "provider": provider["provider"],
            "protocolVersion": provider["protocol"],
            "path": provider["entrypoint"]["path"],
            "args": list(provider["entrypoint"].get("args", [])),
            "workingDirectory": provider["entrypoint"]["workingDirectory"],
        }
        for provider in extension.get("localProviders", [])
    ]


def resolved_cli(extension):
    commands = []
    for command in extension.get("cli", []):
        entry = {"name": command["name"], "path": command["entrypoint"], "args": list(command.get("args", []))}
        if command.get("description"):
            entry["description"] = command["description"]
        commands.append(entry)
    return commands


def rewrite_author_for_platform(author, platform):
    rewritten = copy.deepcopy(author)
    extension = rewritten["extensions"]["com.liyanlabs"]
    for provider in extension["localProviders"]:
        provider["entrypoint"]["path"] = normalize_program_path(provider["entrypoint"]["path"], platform)
    for command in extension.get("cli", []):
        command["entrypoint"] = normalize_program_path(command["entrypoint"], platform)
    return rewritten


def load_tool_catalog(plugin_root, tool_catalog_path):
    validate_relative_path(tool_catalog_path)
    full_path = Path(plugin_root) / tool_catalog_path
    require(full_path.is_file(), f"missing tool catalog: {full_path}")
    raw_bytes = full_path.read_bytes()
    require(0 < len(raw_bytes) <= (2 << 20), f"tool catalog exceeds 2 MiB limit: {tool_catalog_path}")
    parsed = json.loads(raw_bytes)
    require(isinstance(parsed, dict) and parsed.get("schema") == TOOLS_SCHEMA_ID and isinstance(parsed.get("tools"), list) and len(parsed["tools"]) > 0, f"invalid tool catalog schema or tools list: {tool_catalog_path}")
    return raw_bytes


def build_platform_files(client_root, platform, plugin_root=PLUGIN_ROOT):
    source_root = Path(plugin_root)
    author = rewrite_author_for_platform(load_committed_author(source_root), platform)
    extension = author["extensions"]["com.liyanlabs"]
    icon_path = extension["icon"]
    tool_catalog_path = extension["localProviders"][0]["toolCatalog"]
    client_build_path = Path(client_root) / "client-build.json"
    require(client_build_path.is_file(), f"missing client build metadata: {client_build_path}")
    metadata = json.loads(client_build_path.read_bytes())
    require(metadata.get("schema") == CLIENT_BUILD_SCHEMA, "invalid client build schema")
    modules = metadata.get("modules", [])
    require(len(modules) == 2 and {module.get("platform") for module in modules} == {"web", "native"}, "incomplete client platforms in client-build.json")
    declarations = extension["clientModules"]
    reserved_paths = {"plugin.json", "package-manifest.json", icon_path, tool_catalog_path}
    files = {}
    for module in modules:
        declared = next((item for item in declarations if item["id"] == module.get("id") and item["platform"] == module.get("platform")), None)
        require(declared is not None and declared["entry"] == module.get("entry") and declared["inject"] == module.get("inject"), "client build declaration mismatch")
        module_files = module.get("files", [])
        require(isinstance(module_files, list) and len(module_files) > 0, "empty client module file list")
        declared["files"] = [resource["path"] for resource in module_files]
        require(declared["entry"] in declared["files"], f"client module entry missing from files: {declared['entry']}")
        for resource in module_files:
            resource_path = resource["path"]
            validate_relative_path(resource_path)
            require(resource_path not in reserved_paths and not resource_path.startswith(("bin/", "skills/")), f"client resource role conflict: {resource_path}")
            data = (Path(client_root) / resource_path).read_bytes()
            require(len(data) == resource["size"] and sha(data) == resource["sha256"], f"client build resource digest mismatch: {resource_path}")
            require(resource_path not in files or files[resource_path] == (data, "resource"), f"conflicting client module resource: {resource_path}")
            files[resource_path] = (data, "resource")
    files[tool_catalog_path] = (load_tool_catalog(source_root, tool_catalog_path), "tool_catalog")
    icon_full_path = source_root / icon_path
    require(icon_full_path.is_file(), f"missing declared icon: {icon_full_path}")
    icon_bytes = icon_full_path.read_bytes()
    require(0 < len(icon_bytes) <= (256 << 10), f"icon exceeds 256 KiB limit: {icon_path}")
    files[icon_path] = (icon_bytes, "icon")
    for skill_relative, skill_bytes in collect_skill_files(source_root, extension):
        require(skill_relative not in files, f"conflicting skill resource: {skill_relative}")
        files[skill_relative] = (skill_bytes, "skill")
    files["plugin.json"] = (encode(author), "author")
    return author, files


def build_envelope(author, platform, arch, indexed_files):
    extension = author["extensions"]["com.liyanlabs"]
    entrypoints = resolved_entrypoints(extension)
    commands = resolved_cli(extension)
    for entry in entrypoints + commands:
        require(entry["path"] in indexed_files and indexed_files[entry["path"]][1] == "program", f"program entrypoint missing from index: {entry['path']}")
    document = {
        "schema": PACKAGE_SCHEMA,
        "pluginKey": author["name"],
        "version": author["version"],
        "publisher": author["author"]["name"].strip(),
        "platform": platform,
        "arch": arch,
        "authorSha256": sha(indexed_files["plugin.json"][0]),
        "entrypoints": entrypoints,
        "skills": resolved_skills(extension),
        "files": [{"path": file_path, "sha256": sha(file_bytes), "size": len(file_bytes), "role": role} for file_path, (file_bytes, role) in sorted(indexed_files.items())],
    }
    if commands:
        document["cli"] = commands
    return document


def pack_archive(indexed_files, manifest_bytes):
    archive_buffer = io.BytesIO()
    members = sorted(
        [("package-manifest.json", manifest_bytes, 0o600)]
        + [(file_path, file_bytes, 0o700 if role == "program" else 0o600) for file_path, (file_bytes, role) in indexed_files.items()],
        key=lambda item: item[0],
    )
    with gzip.GzipFile(fileobj=archive_buffer, mode="wb", filename="", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for member_name, member_bytes, member_mode in members:
                header = tarfile.TarInfo(member_name)
                header.size, header.mode, header.mtime = len(member_bytes), member_mode, 0
                header.uid, header.gid, header.uname, header.gname = 0, 0, "", ""
                archive.addfile(header, io.BytesIO(member_bytes))
    return archive_buffer.getvalue()


def write_immutable(destination, payload):
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        require(destination.read_bytes() == payload, f"immutable package output conflict: {destination}")
    else:
        destination.write_bytes(payload)


def package_target(
    provider_binary,
    cli_binary,
    platform,
    arch,
    revision,
    output_dir,
    client_root,
    base_url=DEFAULT_BASE_URL,
    version_override=None,
    plugin_root=PLUGIN_ROOT,
):
    validate_base_url(base_url)
    require(bool(GIT_COMMIT_PATTERN.fullmatch(revision)), "revision must be a 40-hex git commit SHA")
    require((platform, arch) in TARGETS, f"unsupported Desktop target: {platform}/{arch}")
    resolved_version = resolve_version(version_override, plugin_root=plugin_root)
    provider_bytes = Path(provider_binary).read_bytes()
    cli_bytes = Path(cli_binary).read_bytes()
    require(0 < len(provider_bytes) <= MAX_BINARY_BYTES, "missing or oversized provider binary")
    require(0 < len(cli_bytes) <= MAX_BINARY_BYTES, "missing or oversized CLI binary")
    author, files = build_platform_files(client_root, platform, plugin_root=plugin_root)
    extension = author["extensions"]["com.liyanlabs"]
    provider_path = extension["localProviders"][0]["entrypoint"]["path"]
    cli_path = extension["cli"][0]["entrypoint"]
    require(provider_path != cli_path, "provider and CLI entrypoints must be distinct")
    indexed = {**files, provider_path: (provider_bytes, "program"), cli_path: (cli_bytes, "program")}
    envelope_doc = build_envelope(author, platform, arch, indexed)
    manifest_bytes = encode(envelope_doc)
    require(0 < len(manifest_bytes) <= MAX_MANIFEST_BYTES, "manifest exceeds maximum allowed size")
    archive_bytes = pack_archive(indexed, manifest_bytes)
    require(0 < len(archive_bytes) <= MAX_BINARY_BYTES, "archive exceeds maximum allowed size")
    package_digest = sha(archive_bytes)
    manifest_digest = sha(manifest_bytes)
    package_rel = f"sha256/{package_digest}/package.tar.gz"
    manifest_rel = f"sha256/{manifest_digest}/manifest.json"
    output_root = Path(output_dir).resolve()
    write_immutable(output_root / package_rel, archive_bytes)
    write_immutable(output_root / manifest_rel, manifest_bytes)
    artifact = {
        "platform": platform,
        "arch": arch,
        "packageUrl": f"{base_url}/{package_rel}",
        "packageSha256": package_digest,
        "packageSize": len(archive_bytes),
        "manifestUrl": f"{base_url}/{manifest_rel}",
        "manifestSha256": manifest_digest,
        "manifestSize": len(manifest_bytes),
    }
    presentation = {
        "schema": METADATA_SCHEMA,
        "envelope": envelope_doc,
        "packageDigest": sha(manifest_bytes),
        "archiveSha256": package_digest,
        "archiveSize": len(archive_bytes),
        "manifestSha256": manifest_digest,
        "manifestSize": len(manifest_bytes),
        "resources": [
            {"path": file_path, "contentBase64": base64.b64encode(file_bytes).decode("ascii")}
            for file_path, (file_bytes, role) in sorted(indexed.items())
            if role in METADATA_ROLES
        ],
    }
    plan = {
        "pluginKey": author["name"],
        "version": resolved_version,
        "publisher": author["author"]["name"].strip(),
        "sourceRevision": revision,
        "package": package_rel,
        "manifest": manifest_rel,
        "artifact": artifact,
        "presentation": presentation,
    }
    plan_path = output_root / f"{platform}-{arch}.plan.json"
    plan_path.write_bytes(encode(plan))
    verify_plan(plan_path, base_url=base_url, plugin_root=plugin_root)
    return plan_path


def verify_artifact_entry(artifact, base_url):
    require((artifact.get("platform"), artifact.get("arch")) in TARGETS, "unsupported artifact target")
    for prefix, filename, size_limit in (("package", "package.tar.gz", MAX_BINARY_BYTES), ("manifest", "manifest.json", MAX_MANIFEST_BYTES)):
        digest, size = artifact.get(f"{prefix}Sha256", ""), artifact.get(f"{prefix}Size", 0)
        require(bool(SHA256_PATTERN.fullmatch(digest)), f"invalid {prefix} SHA-256")
        require(isinstance(size, int) and not isinstance(size, bool) and 0 < size <= size_limit, f"invalid {prefix} size")
        require(artifact.get(f"{prefix}Url") == f"{base_url}/sha256/{digest}/{filename}", f"mutable or unsafe {prefix} URL")


def verify_plan(plan_path, base_url=DEFAULT_BASE_URL, plugin_root=PLUGIN_ROOT):
    validate_base_url(base_url)
    resolved_plan_path = Path(plan_path).resolve()
    plan = json.loads(resolved_plan_path.read_bytes())
    source_root = Path(plugin_root)
    committed = load_committed_author(source_root)
    expected_key = committed["name"]
    expected_version = committed["version"]
    expected_publisher = committed["author"]["name"].strip()
    require(
        plan.get("pluginKey") == expected_key and plan.get("version") == expected_version and plan.get("publisher") == expected_publisher and bool(GIT_COMMIT_PATTERN.fullmatch(plan.get("sourceRevision", ""))),
        "invalid plan identity or source revision",
    )
    artifact = plan["artifact"]
    verify_artifact_entry(artifact, base_url)
    platform, arch = artifact["platform"], artifact["arch"]
    for prefix, filename in (("package", "package.tar.gz"), ("manifest", "manifest.json")):
        digest = artifact[f"{prefix}Sha256"]
        relative = f"sha256/{digest}/{filename}"
        require(plan.get(prefix) == relative, f"plan {prefix} path mismatch")
        file_bytes = (resolved_plan_path.parent / relative).read_bytes()
        require(len(file_bytes) == artifact[f"{prefix}Size"] and sha(file_bytes) == digest, f"{prefix} size or digest mismatch")
    manifest_bytes = (resolved_plan_path.parent / plan["manifest"]).read_bytes()
    manifest = json.loads(manifest_bytes)
    require(encode(manifest) == manifest_bytes, "manifest must be canonical JSON")
    require(
        manifest.get("schema") == PACKAGE_SCHEMA and manifest.get("pluginKey") == expected_key and manifest.get("version") == expected_version and manifest.get("publisher") == expected_publisher and manifest.get("platform") == platform and manifest.get("arch") == arch,
        "manifest identity mismatch",
    )
    with tarfile.open(resolved_plan_path.parent / plan["package"], "r:gz") as archive:
        members = archive.getmembers()
        expected_files = {entry["path"]: entry for entry in manifest["files"]}
        require(len(members) == len(expected_files) + 1 and {member.name for member in members} == set(expected_files) | {"package-manifest.json"}, "unexpected archive member set")
        require(all(member.isfile() and 0 < member.size <= MAX_BINARY_BYTES for member in members), "invalid archive member type or size")
        embedded_manifest = archive.extractfile("package-manifest.json")
        require(embedded_manifest is not None and embedded_manifest.read() == manifest_bytes, "embedded envelope mismatch")
        member_bytes = {}
        for member in members:
            if member.name == "package-manifest.json":
                require(member.mode == 0o600, "package-manifest.json must have mode 0600")
                continue
            descriptor = expected_files[member.name]
            extracted = archive.extractfile(member)
            require(extracted is not None, f"unreadable archive member: {member.name}")
            payload = extracted.read()
            require(len(payload) == descriptor["size"] and sha(payload) == descriptor["sha256"], f"member digest mismatch: {member.name}")
            require(member.mode == (0o700 if descriptor["role"] == "program" else 0o600), f"invalid member mode for {member.name}")
            member_bytes[member.name] = payload
    author_raw = member_bytes["plugin.json"]
    author = json.loads(author_raw)
    require(manifest["authorSha256"] == sha(author_raw) and encode(author) == author_raw, "author canonical digest mismatch")
    expected_author = rewrite_author_for_platform(committed, platform)
    extension = author["extensions"]["com.liyanlabs"]
    expected_extension = expected_author["extensions"]["com.liyanlabs"]
    provider_path = expected_extension["localProviders"][0]["entrypoint"]["path"]
    cli_path = expected_extension["cli"][0]["entrypoint"]
    tool_catalog_path = expected_extension["localProviders"][0]["toolCatalog"]
    icon_path = expected_extension["icon"]
    owned = {"plugin.json": "author", tool_catalog_path: "tool_catalog", icon_path: "icon", provider_path: "program", cli_path: "program"}
    actual_modules = extension["clientModules"]
    expected_modules = expected_extension["clientModules"]
    require(len(actual_modules) == len(expected_modules), "clientModules count mismatch")
    for actual_module, expected_module in zip(actual_modules, expected_modules):
        require(actual_module["entry"] in actual_module["files"], f"client module entry missing from files: {actual_module['entry']}")
        expected_module["files"] = actual_module["files"]
        for resource_path in actual_module["files"]:
            require(resource_path not in owned or owned[resource_path] == "resource", f"client resource role conflict: {resource_path}")
            owned[resource_path] = "resource"
    approved_skills = dict(collect_skill_files(source_root, expected_extension))
    for skill_relative in approved_skills:
        require(skill_relative not in owned, f"skill resource role conflict: {skill_relative}")
        owned[skill_relative] = "skill"
    require(
        author == expected_author and len(owned) == len(expected_files) and all(owned.get(file_path) == descriptor["role"] for file_path, descriptor in expected_files.items()),
        "packaged author or file role ownership mismatch",
    )
    require(member_bytes[tool_catalog_path] == (source_root / tool_catalog_path).read_bytes(), "tools.json differs from committed source")
    require(member_bytes[icon_path] == (source_root / icon_path).read_bytes(), "icon differs from committed source")
    for skill_relative, expected_skill_bytes in approved_skills.items():
        require(member_bytes[skill_relative] == expected_skill_bytes, f"skill resource differs from committed source: {skill_relative}")
    require(manifest["entrypoints"] == resolved_entrypoints(expected_extension), "manifest entrypoints mismatch")
    require(manifest["skills"] == resolved_skills(expected_extension), "manifest skills mismatch")
    require(manifest.get("cli", []) == resolved_cli(expected_extension), "manifest cli mismatch")
    presentation = plan["presentation"]
    require(
        presentation.get("schema") == METADATA_SCHEMA and presentation.get("envelope") == manifest and presentation.get("packageDigest") == sha(manifest_bytes) and presentation.get("archiveSha256") == artifact["packageSha256"] and presentation.get("archiveSize") == artifact["packageSize"] and presentation.get("manifestSha256") == artifact["manifestSha256"] and presentation.get("manifestSize") == artifact["manifestSize"],
        "presentation envelope mismatch",
    )
    expected_meta_paths = sorted(file_path for file_path, role in owned.items() if role in METADATA_ROLES)
    resources = presentation.get("resources", [])
    require([resource["path"] for resource in resources] == expected_meta_paths, "unexpected presentation metadata resources")
    for resource in resources:
        decoded = base64.b64decode(resource["contentBase64"], validate=True)
        require(base64.b64encode(decoded).decode("ascii") == resource["contentBase64"] and decoded == member_bytes[resource["path"]], f"presentation resource content mismatch: {resource['path']}")
    return plan


def format_rfc3339_utc(dt_value):
    utc_value = dt_value.astimezone(datetime.timezone.utc)
    if utc_value.microsecond == 0:
        return utc_value.strftime("%Y-%m-%dT%H:%M:%SZ")
    fraction = f"{utc_value.microsecond:06d}".rstrip("0")
    return f"{utc_value.strftime('%Y-%m-%dT%H:%M:%S')}.{fraction}Z"


def parse_rfc3339_utc(raw_timestamp):
    require(isinstance(raw_timestamp, str) and bool(raw_timestamp), "timestamp must be a non-empty string")
    normalized = f"{raw_timestamp[:-1]}+00:00" if raw_timestamp.endswith("Z") else raw_timestamp
    parsed = datetime.datetime.fromisoformat(normalized)
    require(parsed.tzinfo is not None, f"timestamp must include timezone: {raw_timestamp}")
    return parsed.astimezone(datetime.timezone.utc)


def encode_release_identity(identity):
    fields = (
        "liyanlabs.plugin-release", "1", identity["PluginKey"], identity["Version"],
        identity["DigestSHA256"], identity["PluginSchemaVersion"], identity["ExtensionSchemaVersion"],
        identity["PublisherID"], identity["IssuedAt"], identity["ExpiresAt"], identity["KeyID"],
    )
    parts = []
    for field_value in fields:
        encoded = field_value.encode("utf-8")
        parts.append(struct.pack(">I", len(encoded)))
        parts.append(encoded)
    return b"".join(parts)


def decode_signing_seed(raw_seed):
    require(isinstance(raw_seed, str) and bool(raw_seed), "missing Ed25519 signing seed")
    decoded = base64.b64decode(raw_seed, validate=True)
    require(
        len(decoded) == 32 and base64.b64encode(decoded).decode("ascii") == raw_seed,
        "signing seed must be strict standard base64 encoding of 32 bytes",
    )
    return decoded


def verify_cross_target_consistency(sorted_plans):
    reference_envelope = sorted_plans[0]["presentation"]["envelope"]
    reference_shared = {entry["path"]: entry for entry in reference_envelope["files"] if entry["role"] in SHARED_ROLES}
    for plan in sorted_plans[1:]:
        envelope = plan["presentation"]["envelope"]
        target_shared = {entry["path"]: entry for entry in envelope["files"] if entry["role"] in SHARED_ROLES}
        require(target_shared == reference_shared, f"shared files mismatch for {envelope['platform']}/{envelope['arch']}")
        require(envelope["skills"] == reference_envelope["skills"], "skills mismatch across targets")
        require(len(envelope["entrypoints"]) == len(reference_envelope["entrypoints"]) and len(envelope.get("cli", [])) == len(reference_envelope.get("cli", [])), "entrypoint or CLI count mismatch across targets")


def assemble_admission(
    plans_dir,
    output_path=None,
    base_url=DEFAULT_BASE_URL,
    key_id=None,
    signing_seed_b64=None,
    issued_at=None,
    expires_at=None,
):
    validate_base_url(base_url)
    plan_paths = sorted(Path(plans_dir).glob("*.plan.json"))
    require(len(plan_paths) == len(TARGETS), f"expected {len(TARGETS)} target plans, found {len(plan_paths)}")
    loaded_plans = [verify_plan(plan_file, base_url=base_url) for plan_file in plan_paths]
    seen_targets = set()
    for plan in loaded_plans:
        artifact = plan.get("artifact", {})
        verify_artifact_entry(artifact, base_url)
        target_pair = (artifact["platform"], artifact["arch"])
        require(target_pair not in seen_targets, f"duplicate target plan: {target_pair}")
        seen_targets.add(target_pair)
    require(seen_targets == set(TARGETS), "incomplete Desktop target set")
    sorted_plans = sorted(loaded_plans, key=lambda plan: f"{plan['artifact']['platform']}/{plan['artifact']['arch']}")
    first = sorted_plans[0]
    plugin_key = first["pluginKey"]
    release_version = first["version"]
    publisher = first["publisher"]
    source_revision = first["sourceRevision"]
    require(bool(PLUGIN_VERSION_PATTERN.fullmatch(release_version)), "invalid release version in plans")
    require(bool(GIT_COMMIT_PATTERN.fullmatch(source_revision)), "invalid source revision in plans")
    for plan in sorted_plans[1:]:
        require(
            plan["pluginKey"] == plugin_key
            and plan["version"] == release_version
            and plan["publisher"] == publisher
            and plan["sourceRevision"] == source_revision,
            "platform plan identity mismatch",
        )
    verify_cross_target_consistency(sorted_plans)
    document = {
        "schema": ADMISSION_SCHEMA,
        "pluginKey": plugin_key,
        "version": release_version,
        "publisher": publisher,
        "sourceRevision": source_revision,
        "artifacts": [plan["artifact"] for plan in sorted_plans],
        "presentation": first["presentation"],
    }
    digest_sha256 = sha(encode(document))
    resolved_key_id = key_id or os.environ.get("PLUGIN_RELEASE_SIGNING_KEY_ID")
    require(bool(resolved_key_id) and bool(KEY_ID_PATTERN.fullmatch(resolved_key_id)), "valid signing key ID is required")
    seed_bytes = decode_signing_seed(signing_seed_b64)
    now_utc = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
    issued_dt = parse_rfc3339_utc(issued_at) if issued_at else now_utc - datetime.timedelta(seconds=60)
    expires_dt = parse_rfc3339_utc(expires_at) if expires_at else now_utc + datetime.timedelta(days=365)
    require(expires_dt > issued_dt, "expires_at must be strictly after issued_at")
    identity = {
        "PluginKey": plugin_key,
        "Version": release_version,
        "DigestSHA256": digest_sha256,
        "PluginSchemaVersion": PLUGIN_SCHEMA_VERSION,
        "ExtensionSchemaVersion": EXTENSION_SCHEMA_VERSION,
        "PublisherID": publisher,
        "IssuedAt": format_rfc3339_utc(issued_dt),
        "ExpiresAt": format_rfc3339_utc(expires_dt),
        "KeyID": resolved_key_id,
    }
    signing_payload = encode_release_identity(identity)
    signature_bytes = ed25519_sign(seed_bytes, signing_payload)
    public_key = ed25519_public_key(seed_bytes)
    require(ed25519_verify(public_key, signing_payload, signature_bytes), "self-verification of Ed25519 signature failed")
    admission = {
        "document": document,
        "signature": {
            "identity": identity,
            "signature": base64.b64encode(signature_bytes).decode("ascii"),
        },
    }
    if output_path is not None:
        destination = Path(output_path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(encode(admission))
        if os.name != "nt":
            os.chmod(destination, 0o600)
    return admission


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError(f"catalog admission redirects are forbidden (HTTP {code})")


def validate_admission_envelope(admission):
    require(isinstance(admission, dict), "admission must be a JSON object")
    document, signature = admission.get("document"), admission.get("signature")
    require(isinstance(document, dict) and isinstance(signature, dict), "admission must include document and signature")
    require(document.get("schema") == ADMISSION_SCHEMA, "invalid admission document schema")
    identity, raw_sig = signature.get("identity"), signature.get("signature")
    require(isinstance(identity, dict) and isinstance(raw_sig, str), "invalid signature envelope")
    sig_bytes = base64.b64decode(raw_sig, validate=True)
    require(len(sig_bytes) == 64, "Ed25519 signature must be 64 bytes")
    expected_digest = sha(encode(document))
    require(
        identity.get("PluginKey") == document.get("pluginKey") and identity.get("Version") == document.get("version") and identity.get("PublisherID") == document.get("publisher") and identity.get("DigestSHA256") == expected_digest and identity.get("PluginSchemaVersion") == PLUGIN_SCHEMA_VERSION and identity.get("ExtensionSchemaVersion") == EXTENSION_SCHEMA_VERSION,
        "signature identity does not match admission document",
    )
    return document, identity


def publish_admission(admission, api_origin, admin_secret, dry_run=False, timeout=60.0):
    document, identity = validate_admission_envelope(admission)
    origin = validate_api_origin(api_origin)
    endpoint = f"{origin}/liyanlabs/api/v1/plugins/catalog/admissions"
    if dry_run:
        return {
            "dry_run": True,
            "endpoint": endpoint,
            "plugin_key": document["pluginKey"],
            "version": document["version"],
            "digest_sha256": identity["DigestSHA256"],
        }
    require(bool(admin_secret), "catalog admission admin secret is required")
    payload = encode(admission)
    request = urllib.request.Request(
        endpoint, data=payload, method="POST",
        headers={"X-Admin-Secret": admin_secret, "Content-Type": "application/json", "Accept": "application/json"},
    )
    opener = urllib.request.build_opener(NoRedirectHandler())
    try:
        with opener.open(request, timeout=timeout) as response:
            status = response.status
            body = response.read()
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"catalog admission failed with HTTP {err.code}: {detail}") from err
    require(200 <= status < 300, f"unexpected HTTP status from catalog admission: {status}")
    result = json.loads(body)
    require(
        result.get("plugin_key") == document["pluginKey"] and result.get("version") == document["version"] and result.get("digest_sha256") == identity["DigestSHA256"],
        "catalog admission returned a different release identity",
    )
    require(result.get("catalog_available") is True and result.get("security_state") == "available", "catalog admission release is not available")
    return result


def resolve_signing_seed_from_env(env_name=None):
    if env_name:
        return os.environ.get(env_name, "")
    return os.environ.get("PLUGIN_RELEASE_SIGNING_SEED", "")


def build_parser():
    parser = argparse.ArgumentParser(description="OpenSDL LiyanLabs plugin packager, verifier, signer, and publisher.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    pkg = subparsers.add_parser("package")
    for flag in ("provider-binary", "cli-binary", "platform", "arch", "revision", "output", "client-root"):
        pkg.add_argument(f"--{flag}", required=True)
    pkg.add_argument("--base-url", default=DEFAULT_BASE_URL)
    pkg.add_argument("--version")

    ver = subparsers.add_parser("verify")
    ver.add_argument("--plan", required=True)
    ver.add_argument("--base-url", default=DEFAULT_BASE_URL)

    asm = subparsers.add_parser("assemble")
    asm.add_argument("--plans", required=True)
    asm.add_argument("--output", required=True)
    asm.add_argument("--base-url", default=DEFAULT_BASE_URL)
    for flag in ("key-id", "signing-seed-env", "issued-at", "expires-at"):
        asm.add_argument(f"--{flag}")

    pub = subparsers.add_parser("publish")
    source_group = pub.add_mutually_exclusive_group(required=True)
    source_group.add_argument("--admission")
    source_group.add_argument("--plans")
    pub.add_argument("--api-origin")
    pub.add_argument("--admin-secret-env", default="PLUGIN_CATALOG_ADMIN_SECRET")
    pub.add_argument("--base-url", default=DEFAULT_BASE_URL)
    for flag in ("key-id", "signing-seed-env", "issued-at", "expires-at"):
        pub.add_argument(f"--{flag}")
    pub.add_argument("--timeout", type=float, default=60.0)
    pub.add_argument("--dry-run", action="store_true")

    ver_cmd = subparsers.add_parser("version")
    ver_cmd.add_argument("--override")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    if args.command == "package":
        plan_path = package_target(
            args.provider_binary, args.cli_binary, args.platform, args.arch,
            args.revision, args.output, args.client_root,
            base_url=args.base_url, version_override=args.version,
        )
        print(plan_path)
        return 0
    if args.command == "verify":
        verify_plan(args.plan, base_url=args.base_url)
        print(Path(args.plan).resolve())
        return 0
    if args.command == "assemble":
        admission = assemble_admission(
            args.plans, output_path=args.output, base_url=args.base_url, key_id=args.key_id,
            signing_seed_b64=resolve_signing_seed_from_env(args.signing_seed_env),
            issued_at=args.issued_at, expires_at=args.expires_at,
        )
        print(admission["signature"]["identity"]["DigestSHA256"])
        return 0
    if args.command == "publish":
        if args.admission:
            admission = json.loads(Path(args.admission).read_bytes())
        else:
            admission = assemble_admission(
                args.plans, output_path=None, base_url=args.base_url, key_id=args.key_id,
                signing_seed_b64=resolve_signing_seed_from_env(args.signing_seed_env),
                issued_at=args.issued_at, expires_at=args.expires_at,
            )
        api_origin = args.api_origin or os.environ.get("PLUGIN_CATALOG_API_ORIGIN", "")
        admin_secret = os.environ.get(args.admin_secret_env, "")
        result = publish_admission(admission, api_origin, admin_secret, dry_run=args.dry_run, timeout=args.timeout)
        print(json.dumps(result, sort_keys=True))
        return 0
    if args.command == "version":
        print(resolve_version(args.override))
        return 0
    raise ValueError(f"unsupported command: {args.command}")


if __name__ == "__main__":
    raise SystemExit(main())
