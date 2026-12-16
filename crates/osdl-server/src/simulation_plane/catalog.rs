use osdl_proto::v1 as pb;
use serde::Deserialize;
use tonic::Status;

use super::hub::{parse_pull_reference, validate_digest_status, HubOrigin};

const MAX_CATALOG_PAGE_BYTES: usize = 1024 * 1024;
const MAX_QUERY_PARAM_BYTES: usize = 256;
const MAX_TAG_PARAM_BYTES: usize = 128;
const MAX_SEGMENT_BYTES: usize = 128;

#[derive(Deserialize)]
struct HubPage {
    items: Vec<HubAsset>,
    #[serde(default)]
    next_cursor: Option<String>,
}

#[derive(Deserialize, Default)]
struct HubPreview {
    #[serde(default)]
    url: String,
    #[serde(default)]
    digest: String,
    #[serde(default)]
    thumbnail_url: String,
}

#[derive(Deserialize)]
struct HubAsset {
    #[serde(default)]
    preview: Option<HubPreview>,
    #[serde(default)]
    thumbnail_url: String,
    namespace: String,
    name: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    description: String,
    #[serde(default, rename = "type", alias = "asset_type")]
    asset_type: String,
    #[serde(default)]
    category: String,
    version: String,
    manifest_digest: String,
    #[serde(default)]
    preview_digest: String,
    pull_reference: String,
    #[serde(default)]
    tags: Vec<String>,
}

pub(crate) async fn search_hub_assets(
    http: &reqwest::Client,
    origin: &HubOrigin,
    request: &pb::SearchHubAssetsRequest,
) -> Result<pb::SearchHubAssetsResponse, Status> {
    let asset_type = pb::HubAssetType::try_from(request.asset_type)
        .map_err(|_| Status::invalid_argument("invalid asset_type"))?;
    let url = build_catalog_url(origin, asset_type, request)?;
    let response = http
        .get(url)
        .send()
        .await
        .map_err(|error| Status::unavailable(format!("hub catalog unreachable: {error}")))?;
    if !response.status().is_success() {
        return Err(Status::unavailable(format!(
            "hub catalog request returned HTTP {}",
            response.status().as_u16()
        )));
    }
    let bytes = read_bounded_body(response, MAX_CATALOG_PAGE_BYTES).await?;
    let page: HubPage = serde_json::from_slice(&bytes)
        .map_err(|_| Status::unavailable("hub catalog returned invalid json"))?;
    let active_host = origin.registry_host();
    let mut assets = Vec::with_capacity(page.items.len());
    for asset in page.items {
        validate_catalog_segment(&asset.namespace, "namespace")?;
        validate_catalog_segment(&asset.name, "name")?;
        validate_catalog_segment(&asset.version, "version")?;
        validate_digest_status(&asset.manifest_digest)
            .map_err(|_| Status::unavailable("hub catalog returned invalid manifest digest"))?;
        let parsed_pull = parse_pull_reference(&asset.pull_reference, active_host)
            .map_err(|_| Status::unavailable("hub catalog returned invalid pull reference"))?;
        if parsed_pull.digest() != Some(asset.manifest_digest.as_str()) {
            return Err(Status::unavailable(
                "hub catalog manifest digest does not match pull reference",
            ));
        }
        let reference = parsed_pull.canonical_bare();
        let preview = asset.preview.unwrap_or_default();
        let preview_digest = if !asset.preview_digest.is_empty() {
            asset.preview_digest
        } else {
            preview.digest
        };
        if !preview_digest.is_empty() {
            validate_digest_status(&preview_digest)
                .map_err(|_| Status::unavailable("hub catalog returned invalid preview digest"))?;
        }
        let preview_url = resolve_same_origin_url(origin, &preview.url)?;
        let raw_thumbnail = if !asset.thumbnail_url.is_empty() {
            asset.thumbnail_url
        } else {
            preview.thumbnail_url
        };
        let thumbnail_url = resolve_same_origin_url(origin, &raw_thumbnail)?;
        let resolved_type = if !asset.asset_type.is_empty() {
            asset.asset_type
        } else {
            default_asset_type_label(asset_type).to_owned()
        };
        assets.push(pb::HubAssetSummary {
            namespace: asset.namespace,
            name: asset.name,
            display_name: asset.display_name,
            description: asset.description,
            asset_type: resolved_type,
            category: asset.category,
            version: asset.version,
            reference,
            manifest_digest: asset.manifest_digest,
            preview_digest,
            preview_url,
            thumbnail_url,
            tags: asset.tags,
        });
    }
    Ok(pb::SearchHubAssetsResponse {
        assets,
        next_cursor: page.next_cursor,
    })
}

fn default_asset_type_label(asset_type: pb::HubAssetType) -> &'static str {
    match asset_type {
        pb::HubAssetType::Scene => "scene",
        pb::HubAssetType::Instrument => "instrument",
        pb::HubAssetType::Model => "model",
        pb::HubAssetType::All | pb::HubAssetType::Unspecified => "",
    }
}

pub(crate) fn resolve_same_origin_url(origin: &HubOrigin, raw: &str) -> Result<String, Status> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let resolved = origin
        .url()
        .join(trimmed)
        .map_err(|_| Status::unavailable("hub catalog returned invalid asset url"))?;
    let origin_url = origin.url();
    let same_host = resolved
        .host_str()
        .zip(origin_url.host_str())
        .is_some_and(|(left, right)| left.eq_ignore_ascii_case(right));
    if resolved.scheme() != origin_url.scheme()
        || !same_host
        || resolved.port_or_known_default() != origin_url.port_or_known_default()
        || !resolved.username().is_empty()
        || resolved.password().is_some()
    {
        return Err(Status::unavailable(
            "hub catalog returned cross-origin asset url",
        ));
    }
    Ok(resolved.into())
}

pub(crate) fn build_catalog_url(
    origin: &HubOrigin,
    asset_type: pb::HubAssetType,
    request: &pb::SearchHubAssetsRequest,
) -> Result<reqwest::Url, Status> {
    if asset_type == pb::HubAssetType::Unspecified {
        return Err(Status::invalid_argument("asset_type is required"));
    }
    validate_query_param(&request.query, MAX_QUERY_PARAM_BYTES, "query")?;
    validate_query_param(&request.cursor, MAX_QUERY_PARAM_BYTES, "cursor")?;
    validate_query_param(&request.tag, MAX_TAG_PARAM_BYTES, "tag")?;

    let limit = if request.limit == 0 {
        32
    } else {
        request.limit.min(32)
    };
    let mut url = origin
        .url()
        .join("/api/v1/assets")
        .map_err(|_| Status::invalid_argument("invalid hub catalog endpoint"))?;
    {
        let mut pairs = url.query_pairs_mut();
        match asset_type {
            pb::HubAssetType::Scene => {
                pairs.append_pair("type", "scene");
                pairs.append_pair("tag", "laboratory");
            }
            pb::HubAssetType::Instrument => {
                pairs.append_pair("type", "instrument");
                if !request.tag.is_empty() {
                    pairs.append_pair("tag", &request.tag);
                }
                pairs.append_pair("capability", "visual");
            }
            pb::HubAssetType::Model => {
                if !request.tag.is_empty() {
                    pairs.append_pair("tag", &request.tag);
                }
                pairs.append_pair("capability", "visual");
            }
            pb::HubAssetType::All => {
                if !request.tag.is_empty() {
                    pairs.append_pair("tag", &request.tag);
                }
            }
            pb::HubAssetType::Unspecified => unreachable!(),
        }
        pairs
            .append_pair("limit", &limit.to_string())
            .append_pair("sort", "name");
        if !request.query.is_empty() {
            pairs.append_pair("query", &request.query);
        }
        if !request.cursor.is_empty() {
            pairs.append_pair("cursor", &request.cursor);
        }
    }
    Ok(url)
}

fn validate_query_param(value: &str, max_bytes: usize, field: &str) -> Result<(), Status> {
    if value.len() > max_bytes || value.chars().any(char::is_control) {
        return Err(Status::invalid_argument(format!(
            "invalid catalog parameter: {field}"
        )));
    }
    Ok(())
}

fn validate_catalog_segment(value: &str, field: &str) -> Result<(), Status> {
    if value.is_empty()
        || value.len() > MAX_SEGMENT_BYTES
        || matches!(value, "." | "..")
        || value.chars().any(|character| {
            character.is_control()
                || character.is_whitespace()
                || matches!(character, '/' | '\\' | ':' | '@')
        })
    {
        return Err(Status::unavailable(format!(
            "hub catalog returned invalid {field}"
        )));
    }
    Ok(())
}

fn append_bounded(buffer: &mut Vec<u8>, chunk: &[u8], limit: usize) -> Result<(), Status> {
    if buffer.len() > limit || chunk.len() > limit - buffer.len() {
        return Err(Status::failed_precondition("response exceeds size limit"));
    }
    buffer.extend_from_slice(chunk);
    Ok(())
}

async fn read_bounded_body(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Vec<u8>, Status> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(Status::failed_precondition("response exceeds size limit"));
    }
    let mut buffer = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| Status::unavailable(format!("hub response read failed: {error}")))?
    {
        append_bounded(&mut buffer, &chunk, limit)?;
    }
    Ok(buffer)
}
