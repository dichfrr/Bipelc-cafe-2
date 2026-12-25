# Bipelc Cafe desktop updates

Bipelc Cafe desktop releases are published from the `main` branch by the
`.github/workflows/bipelc-auto-update.yml` workflow.

## Windows update flow

1. A change is merged or pushed to `main`.
2. GitHub Actions increments the patch version and builds the Windows NSIS
   installer plus the `latest.yml` and blockmap files required by
   `electron-updater`.
3. The workflow publishes those files as a GitHub Release in
   `dichfrr/Bipelc-cafe-2`.
4. Packaged Windows installations check the stable release channel. Users can
   download an available update from the in-app update prompt and restart to
   install it.

The updater must only be enabled for packaged direct-download Windows builds.
Development, unpacked, and store-managed builds use their respective managed
update behavior. The application data directory and database identity must
remain stable across branded releases so updates preserve existing cafe data.

## Build configuration note

The Windows installer uses the supported electron-builder configuration fields; company branding is supplied through package metadata and installer resources rather than an unsupported root-level `companyName` option.

## Release verification

Before treating a release as production-ready, verify that the Actions run
succeeded, the release contains the installer, `latest.yml`, and the matching
blockmap, and the installer can update an existing installation without
removing its local database or backups.

### Windows application icon

The Windows installer uses `assets/icon-512.png` as its icon source. Keep this image at 256×256 pixels or larger; the legacy `assets/icon.ico` contains only a 64×64 image and must not be used for Windows packaging.

### In-app update smoke test

After installing a published Windows release, publish one subsequent patch
release and verify the installed app can detect it, download it, and restart
into the newer version. Confirm the app data and database remain intact.

### Bipelc Cafe logo assets

The desktop sidebar displays `frontend/public/logo.svg`. The Windows installer and desktop tray use `assets/icon-512.png` and `assets/icon.png`; keep these raster icons in sync with the SVG mark when branding changes.
