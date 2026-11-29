# LibGen (`libgen.li`) Endpoint Wire Reference

Verified live on `2026-11-29` (both directly from a residential IP and from the Tencent Cloud VPS via local Tor SOCKS5 `socks5h://127.0.0.1:9050`). No credentials, cookies, or CAPTCHA are required.

## 1. Search Endpoint

- **URL**: `GET https://libgen.li/index.php?req=<url-encoded-query>&res=25`
- **Auth**: None (anonymous). Send a browser-like `User-Agent`.
- **Response**: HTML page containing `#tablelibgen` rows (`<tr>...</tr>`).
- **Observed latency**: ~2.0s over Tor SOCKS5, ~2.6s direct. Default connector timeout is `4000 ms`.
- **Row anatomy (captured live for `"verity colleen hoover"`):**

```html
<tr>
  <td><a data-toggle="tooltip" title="Add/Edit : 2024-06-01/2024-06-01; ID: 104998849<br>Colleen Hoover - Verity" href="edition.php?id=148282010">Verity <i></i></a> ...</td>
  <td>Colleen Hoover</td>
  <td>Hoover Ink, Inc.</td>
  <td><nobr>2018</nobr></td>
  <td>English</td>
  <td>0</td>
  <td><nobr><a href="/file.php?id=104998849">516 kB</a></nobr></td>
  <td>epub</td>
  <td><a title="libgen" href="/ads.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8">...</a></td>
</tr>
```

- **Filtering**: Keep only `epub` and `pdf` rows; drop `mobi`, `azw3`, `djvu`, `fb2`, `cbz`, `cbr`. Deduplicate by lowercase 32-hex MD5. Prefer `epub` ahead of `pdf` and cap at 10 results.
- **Opaque source ref**: `libgen:<32-hex-md5>` (never store the temporary download key).

## 2. Two-Step Keyed Download Chain

> **Important**: The download `key` returned by `ads.php` is minted fresh per request. Never persist or cache `key` values.

1. **Fetch download page**:
   - `GET https://libgen.li/ads.php?md5=<32-hex-md5>`
   - Extract relative href matching `get.php?md5=<32-hex-md5>&key=<KEY>` (HTML-entity `&amp;` decoded to `&`).
2. **Fetch file through CDN redirect**:
   - `GET https://libgen.li/get.php?md5=<md5>&key=<KEY>`
   - Responds with `302` redirect to CDN (e.g., `https://cdn2.booksdl.lc/get.php?md5=...&key=...`).
   - Connector follows redirects manually (max 5 hops) and validates every hop against `isBlockedMetadataHost` before fetching.
   - Verified live artifact: `Verity` EPUB (`md5=17ba04c1dd9cde1eb29d31d88e8696d8`), `528,504` bytes, ZIP/EPUB magic header `50 4b 03 04` (`PK\x03\x04`).

## 3. Environment Variables

- `LIBGEN_DOMAIN` (optional): Base origin override, default `https://libgen.li` (trailing slashes stripped).
- `LIBGEN_PROXY_URL` (optional): SOCKS5 proxy URL scoped exclusively to LibGen requests (e.g., `socks5h://127.0.0.1:9050` when deploying on cloud/datacenter VPS IPs where LibGen+ returns nginx `503 Service Temporarily Unavailable`). Leave unset for direct requests in local development.

## 4. Failure Modes & HTTP Mapping

| Failure condition | Connector behavior | Attach API status |
| --- | --- | --- |
| Malformed `sourceRef` (not `libgen:<32-hex>`) | Throws `LibgenInvalidRefError` synchronously before queueing | `400` |
| Search returns `503`, times out, or network fails | `searchLibgen` returns `[]` without throwing | n/a (graceful degradation) |
| `ads.php` missing `get.php` key (e.g., transient upstream MySQL `max_user_connections`) | Throws `LibgenDownloadError` | `502` |
| Redirect target hits private/metadata host or exceeds 5 hops | Throws `LibgenDownloadError` | `502` |
| CDN fetch fails or returns non-2xx | Throws `LibgenDownloadError` | `502` |
| File `Content-Length` or streamed bytes exceed `50 MB` | Throws `Error("Remote ebook exceeds the 50 MB size limit.")` | `413` |
