//! The region asked of the server. EUW sends nothing, as before regions; for
//! Korea `region=kr` is added and the answer must say it honoured it, because
//! an older server ignores the parameter and answers with EUW data.

use hpl_shared::{Region, REGION_HEADER};
use reqwest::header::HeaderMap;
use reqwest::{StatusCode, Url};

pub(crate) fn ask(url: &mut Url, region: Region) {
    if region != Region::Euw {
        url.query_pairs_mut().append_pair("region", region.param());
    }
}

/// Whether this answer can be taken for the region asked. Refusals made before
/// the region is looked at (key, rate) and server failures carry no mark and
/// keep their own meaning.
pub(crate) fn honoured(region: Region, status: StatusCode, headers: &HeaderMap) -> bool {
    region == Region::Euw
        || headers
            .get(REGION_HEADER)
            .is_some_and(|v| v.as_bytes() == region.param().as_bytes())
        || matches!(status.as_u16(), 401 | 403 | 429 | 500..=599)
}
