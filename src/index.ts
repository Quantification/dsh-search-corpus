import type { Context } from '@deepseek-ai/cordis'

/**
 * `@quantification/dsh-search-corpus` — bundle package root plugin.
 *
 * This package is the installable DSH bundle: its `cordis.patch.yml`
 * inserts the seam plugin (`@quantification/dsh-search`), this root
 * plugin, and this package's own subpath plugin (`./manager`).
 *
 * The Lucivy search engine is no longer a bundle subpath plugin: it ships
 * as its own standalone package, `@quantification/dsh-lucivy`, which
 * inserts its `dsh-lucivy` row into the `search-engines` group through its
 * own `cordis.patch.yml`.
 *
 * The root plugin itself is intentionally minimal. Its load-bearing job
 * is to anchor client discovery: `dsh-client-modules` scans Loader rows
 * for packages declaring `dsh.client`, but only exact-package rows
 * qualify — subpath rows (`@quantification/dsh-search-corpus/manager`)
 * are classified "not a client row" and skipped. Mounting the package
 * root by its exact name is what makes the scan resolve this package's
 * manifest, find `dsh.client`, and serve `./client` to the browser.
 * (Same shape as `@deepseek-ai/dsh-web-app`, whose root export is the
 * bundle's runtime-glue plugin mounted by an exact row.)
 */
export const name = 'dsh-search-corpus'

export function apply(_ctx: Context): void {
  // Client-discovery anchor only; see module doc above.
}
