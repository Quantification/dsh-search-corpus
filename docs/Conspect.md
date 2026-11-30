
Dumps the actual profile-specific .yml config to file
```bash
dsh --profile web --dump-config > ./dump-dsh-config.yml
```

Builds TS to JS. Run from the bundle root dir.
```bash
tsc -b tsconfig.json
```

Run from the bundle root dir.
```bash
npm install # Installs the project's declared dependencies (and runs applicable lifecycle scripts: preinstall-> install->postinstall->prepare, names of scripts to run are predefined by npm).
npm run build # Runs the project's build script, if defined in package.json
```

```bash
dsh plugin --profile web add .

dsh plugin --profile web remove @quantification/dsh-search-corpus
```