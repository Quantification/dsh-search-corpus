**Decision**: elevate lucivy to npm package = dsh package bundle with separate package.json and cordis.patch.yml. 

**Rationale**: search engine requires dedicated settings persistent storage/ Web UI card.

**Contra**: requires dedicated `dsh plugin add` command strictly after the `dsh-search-corpus`for correct Cordis config patch composition.