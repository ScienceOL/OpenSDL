mod cache;
mod catalog;
pub mod daemon;
pub mod glb;
mod layout;
mod manifest;
mod materialize;
mod media_types;
pub mod model;
mod package;
mod paths;
mod reference;
mod registry;
pub mod room;

pub use cache::{AssetCache, CacheLease};
pub use catalog::{AssetSummary, PruneReport};
pub use layout::inspect_layout;
pub use manifest::{
    AssetBindings, AssetCompatibility, AssetError, AssetLicense, AssetLineage, AssetMetadata,
    AssetPreview, AssetRuntime, AssetSource, AssetSpec, AssetType, Capability, CompatibilityStatus,
    RuntimeCompatibility, RuntimeEngine, SourceFormat, ValidatedAsset, VirtualAssetManifest,
    API_VERSION, KIND,
};
pub use materialize::materialize;
pub use media_types::{
    ARTIFACT_TYPE, CONFIG_MEDIA_TYPE, INDEX_MEDIA_TYPE, MANIFEST_MEDIA_TYPE, PREVIEW_MEDIA_TYPE,
    SOURCE_MEDIA_TYPE,
};
pub use package::{
    build_source_archive, pack_directory, thumbnail_media_type, OciDescriptor, PackageDescriptor,
};
pub use paths::ValidatedPaths;
pub use reference::{has_explicit_registry, validate_digest, AssetReference};
pub use registry::{PullResult, PushResult, RegistryClient, RegistryCredentials};
pub use room::{
    parse_room_layout_from_glb_bytes, read_room_layout, validate_simulation_room_package,
    BenchDescriptor, CameraPreset, CutawayGroup, RoomBounds, RoomLayout, RoomLightingMode,
    RoomTopology, RoomValidationIssue, RoomValidationReport, MAX_ROOM_GLB_JSON_BYTES,
    MAX_ROOM_PREVIEW_BYTES,
};
