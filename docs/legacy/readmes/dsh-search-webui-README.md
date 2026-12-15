# `@quantification/dsh-search-webui`

Configuration face of the `@quantification/dsh-search-corpus` bundle.

- Host half exports a Schemastery `Config` with one volatile field, `tools`, an
  editable list of tool settings (`tool_name`, `tool_description`,
  `tool_system_prompt_section`, `search_engine_id`, `path_to_corpus`).
- Browser half contributes that list to `plugins.bundle.config` on the Plugins
  page, keyed by the bundle package name so it renders in the bundle's card
  under the global on/off switch. Rows expand on click; add/edit/delete write
  through the Host settings editor.

This package owns configuration and its display only. It does not register
tools, change search engines, or alter any sibling package.

## Where the Web UI settings live

In the Web UI, open **Plugins**, find the **Search corpus**
(`@quantification/dsh-search-corpus`) bundle, and open its card/page. The new
**Search tools** section is rendered directly under the bundle's global on/off
switch (between the description and the list of bundle rows).

Each tool row shows `tool_name`, `search_engine_id`, and `path_to_corpus`;
clicking a row expands its `tool_description` and
`tool_system_prompt_section`. The section also provides **Add tool**, **Edit**,
and **Delete** controls.

The section is contributed by [client.js](client.js) through the
`plugins.bundle.config` slot, keyed by the bundle's package name, so it appears
inside that bundle's card rather than as a separate Plugins-page entry.

### Storage file for those Web UI settings

Edits made in that card are persisted by DSH's config editor into the active
profile's `cordis.patch.yml` — for the default web profile:

```
~/.dsh/profiles/web/cordis.patch.yml
```

under an override row with `id: dsh-search-webui` and a `config.tools` list. With
no override present, the starter value declared in [src/index.ts](src/index.ts)
is used. The bundle's own `cordis.patch.yml` holds only the plugin row.
