import re

GLB_MAGIC = 0x46546C67
GLB_VERSION = 2
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942
OPENEXR_MAGIC = b"\x76\x2f\x31\x01"
MAX_PREVIEW_BYTES = 32 * 1024 * 1024
MAX_ROOM_GLB_JSON_BYTES = 4 * 1024 * 1024
CUTAWAY_DOT_THRESHOLD = 0.15

CUTAWAY_NORMALS_GLTF = {
    "Cutaway_Ceiling": [0.0, 1.0, 0.0],
    "Cutaway_East": [1.0, 0.0, 0.0],
    "Cutaway_West": [-1.0, 0.0, 0.0],
    "Cutaway_North": [0.0, 0.0, -1.0],
    "Cutaway_South": [0.0, 0.0, 1.0],
}

NON_BENCH_OBJECT_TOKENS = (
    "spandrel",
    "sill",
    "cardboard",
    "shipping",
    "shelf",
    "tray",
    "apron",
    "corner return",
    "gasket",
    "plate core",
    "isolation pad",
    "desk rail",
    "freezer",
    "chest",
    "lid",
    "floor",
    "ceiling",
    "wall",
    "window",
    "mullion",
)

BENCH_PRIORITY_TOKENS = (
    "worktop",
    "work surface",
    "work deck",
    "bench",
    "counter",
    "tabletop",
    "island",
    "basin rim",
)

PROCEDURAL_NODE_TYPES = {
    "TEX_NOISE",
    "TEX_VORONOI",
    "TEX_WAVE",
    "TEX_MUSGRAVE",
    "TEX_BRICK",
    "TEX_CHECKER",
    "TEX_GRADIENT",
    "TEX_MAGIC",
    "TEX_WHITE_NOISE",
    "AMBIENT_OCCLUSION",
    "VALTORGB",
    "MAP_RANGE",
    "MIX_RGB",
    "MIX",
}

DNS_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
SEMVER_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")


def slugify(text):
    cleaned = re.sub(r"[^a-z0-9]+", "_", text.strip().lower()).strip("_")
    return cleaned or "bench"


