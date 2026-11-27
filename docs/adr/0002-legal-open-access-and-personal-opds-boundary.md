---
status: accepted
---

# Legal Open-Access and Personal OPDS Ebook Boundary

Ex Libris, Mila must stay strictly within legal distribution and SSRF-safe server-side fetching rules, so shadow libraries and arbitrary remote download proxies are out of scope. We decided to restrict automated ebook discovery and server-side EPUB/PDF downloads to approved public-domain and open-access catalogs (Project Gutenberg, Standard Ebooks, Internet Archive public domain, and DOAB open-access titles hosted on allowlisted OAPEN domains) plus Mila's own configured Personal OPDS server, while promoting unmatched Personal OPDS and open-access matches into standalone search results. This improves legitimate book discovery for both open-access titles and personally owned libraries without weakening copyright or security boundaries.

## Consequences

- Server-side ebook downloads only allow HTTPS fetches from explicitly allowlisted open-access hosts (`gutenberg.org`, `standardebooks.org`, `archive.org`, `openlibrary.org`, `books.google.com`, `directory.doabooks.org`, `library.oapen.org`) or the exact origin of the user's configured Personal OPDS URL.
- DOAB entries whose download links point to non-allowlisted third-party publisher hosts are not proxied through the server download route.
- Add Book search surfaces standalone results from Personal OPDS and approved open-access catalogs even when Google Books or Open Library do not return a matching metadata card.
