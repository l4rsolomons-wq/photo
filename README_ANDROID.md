# Prism for Android (APK)

Prism Photo Editor packaged as a standalone Android app with
[Capacitor](https://capacitorjs.com). The app is the same web editor from
this repository, wrapped in a native shell: all processing happens locally
on the phone, works fully offline, and uses **no Google Play Services, no
accounts, no cloud uploads, no telemetry or analytics** — and the APK
requests **no user permissions at all** (not even INTERNET; every asset is
packaged inside the APK). The only permission-shaped entry in the final
manifest is AndroidX's self-defined `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
guard, which is signature-level, grants no capability, and never appears
in Android's permission UI; CI allowlists exactly that one and fails on
anything else..

## Compatibility

| | |
|---|---|
| Package | `io.github.l4rsolomons.prism` |
| Version | 2.5.0 (versionCode 2) |
| Minimum Android | 6.0 (API 23) |
| Built/tested target | Android 10 (API 29) / EMUI 10.1, optimized for 4 GB RAM devices such as the Huawei P Smart 2021 (Kirin 710A) |
| Google Play Services | Not required and not used (no GMS APIs, no Firebase) |
| Works offline | Yes — the full editor is packaged in the APK |

On Huawei phones the app renders with the device's built-in WebView
(provided by EMUI/Huawei Mobile Services), so keep **WebView** updated via
AppGallery/EMUI updates for the best experience.

## Install the APK (manual, Huawei-friendly)

1. Open the [Prism website](https://l4rsolomons-wq.github.io/photo/) on the
   phone and tap **Install** → **Download Android APK**
   (or download `prism-photo-editor-2.5.0.apk` from the
   [GitHub Release](https://github.com/l4rsolomons-wq/photo/releases/tag/prism-android-v1.1.0)).
2. Open the downloaded file (notification shade, or Files → Downloads).
3. Android may ask you to allow installation from the source you downloaded
   from (browser or Files): this is the standard “install unknown apps”
   prompt. Allow it for that source only, then tap **Install**.
   - On EMUI you can also pre-enable it under
     **Settings → Security → More settings → Install via unknown sources**
     and toggle it on just for your browser/Files app.
4. Tap **Install**, then open **Prism Photo Editor** from your app drawer.

No sign-in and no network connection are needed at any point.

## Updating

Download the newest APK and install it over the old one — Android keeps
the app's data (photos are never copied into the app; saved looks/My
Presets live in app storage and are preserved). Updates must carry the
same signing key (below); if you ever see “signature mismatch”, uninstall
the old version first, then install the new one.

## Uninstalling

Long-press the Prism icon → **Uninstall**, or
**Settings → Apps → Prism Photo Editor → Uninstall**.

## Memory behaviour on 4 GB devices

Built for midrange phones (e.g. Huawei P Smart 2021, 4 GB RAM):

- Previews render at a reduced size on low-memory phones (≤950 px on
  devices reporting ≤4 GB RAM with touch), so sliders stay fluid;
  rendering is sequential (one pipeline pass at a time), never parallel
  full-resolution batches.
- Very large photos get a capped working copy (4000 px long edge) with an
  on-screen warning, instead of allocating a full-resolution buffer that
  could crash a 4 GB device. Export renders from that working copy.
- Heavy renders run off the main thread (preview worker / Accurate
  Preview) to keep the interface responsive.

Export, crop, presets, undo/redo and offline behaviour are the same
features as the website/PWA version.

## Signing

Signing keys and passwords are **never committed to this repository**
(Phase 9 privacy/security policy). Release builds are signed in CI from
GitHub Actions secrets when present:

- `ANDROID_KEYSTORE_BASE64` — base64 of your `.keystore` file
- `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`

To create your own long-lived key (and keep future updates installable
over each other):

```bash
keytool -genkeypair -keystore prism-release.keystore -alias prism \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storepass 'YOUR_STORE_PASSWORD' -keypass 'YOUR_KEY_PASSWORD' \
  -dname "CN=Prism Photo Editor"
base64 -w0 prism-release.keystore   # paste into the ANDROID_KEYSTORE_BASE64 secret
```

Notes on the current release: the 2.4.0 APK (release
`prism-android-v1.0.0`) was signed with a key that was committed to this
repository at the time and has since been removed — treat that key as
exposed and retired. The 2.5.0 APK (`prism-android-v1.1.0`) was signed by
CI with a build-specific key because no secrets were configured yet, so
upgrading from 2.4.0 means uninstalling the old app first, then
installing 2.5.0. Once the secrets above are set with a key you control,
every following release keeps the same identity and installs as a normal
update. For local builds, copy `android/keystore.properties.example` to
`android/keystore.properties` (gitignored) and fill in your own values.

## Building from source

Prerequisites: Node 22, JDK 21 (Capacitor 7 compiles with Java 21), Android SDK (platforms;android-35 and
build-tools;35.0.0), and the Android SDK pointed to by `ANDROID_HOME`
(or `android/local.properties` with `sdk.dir=...`).

```bash
npm ci
npm run android:sync        # copies the web app into www/ and syncs Capacitor
cd android
./gradlew :app:assembleRelease   # signed APK: app/build/outputs/apk/release/
./gradlew :app:assembleDebug     # unsigned debug build for development
```

`www/` and everything under `android/app/src/main/assets/public/` are
generated by the sync step — never edit them by hand.

### CI / publishing

`.github/workflows/android.yml` builds and verifies the APK
(`apksigner verify`, badging/permissions dump) and publishes it as a
GitHub Release asset. Run it manually from the Actions tab
(“Android APK” → publish), or push a tag such as `prism-android-v1.0.0`.
The website's download button points at that release asset; do not link
the button anywhere else.

### Version bump checklist

1. `package.json` → new version.
2. `android/app/build.gradle` → `versionName` and bump `versionCode`.
3. `index.html` install dialog → `apkVersion`, `apkSize`, APK file name
   and download URL (tag + file name).
4. `sw.js` → bump cache version; update `tests/engine.test.js`.
5. Re-run the Android workflow and confirm the published file size
   still matches the size shown on the website.

## Testing

- **CI build verification:** the Android workflow compiles the release
  APK, verifies its signature with `apksigner`, and dumps badging +
  requested permissions (expected: package `io.github.l4rsolomons.prism`,
  zero permissions).
- **Android 10 emulator:** `.github/workflows/android-emulator.yml`
  boots an API 29 (Android 10) x86_64 emulator, installs a debug build,
  launches the app, and uploads a screenshot + UI dump + logcat slice as
  workflow artifacts.
- **Web regression:** the website test suites (`npm test`, DOM smoke,
  browser QA) cover the shared editor code that runs inside the app.

**Not tested on physical hardware:** no Huawei P Smart 2021 (or any
physical Android device) was available while preparing this release, so
“works on the P Smart 2021” is a compatibility target based on API level,
memory behaviour and the emulator/build verification above — not a
verified claim on that exact handset. The sandbox used to prepare the
release also has no local JDK/Android SDK, so the Gradle build itself
runs in CI (see the workflow runs), while project generation, asset
sync and packaging were verified locally.
