# BountyMate AI for Android

Native Kotlin app using Jetpack Compose Material 3. It connects to the existing BountyMate Node backend; model provider credentials remain on the backend and are never stored in the Android app.

## Requirements

- JDK 17 or newer.
- Android SDK Platform 35 and Build Tools 35.0.0.
- Android Studio (recommended) or the included Gradle wrapper.

Open this `android/` directory in Android Studio and sync Gradle, or build from a shell:

```sh
./gradlew assembleDebug
```

Install on a connected device/emulator:

```sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Connect to the backend

Start the backend from the repository root with its provider key configured:

```sh
AI_API_KEY="your-provider-api-key" npm start
```

The app's default URL, `http://10.0.2.2:8080`, is the Android emulator's host-machine alias. Change the Backend URL in the app for another emulator setup or a physical device. A physical device must be able to reach the Node server; the server's default localhost binding is intentionally not exposed to the LAN. If binding it to a trusted LAN is necessary, configure `HOST=0.0.0.0`, firewall the port, and prefer HTTPS for non-development use. The app persists the URL locally.

The app supports session creation, agent selection, group chat, agent threads, timeline, search, pause/resume/stop, and JSON transcript sharing. WebSocket events refresh the conversation and show actual in-flight agent requests.

## Release APK

Create a keystore outside source control:

```sh
keytool -genkeypair -v -keystore bountymate-release.jks -alias bountymate \
  -keyalg RSA -keysize 2048 -validity 10000
```

Set the following environment variables in the build shell and run `./gradlew assembleRelease`:

```sh
export BMT_RELEASE_STORE_FILE="/absolute/path/to/bountymate-release.jks"
export BMT_RELEASE_STORE_PASSWORD="your-keystore-password"
export BMT_RELEASE_KEY_ALIAS="bountymate"
export BMT_RELEASE_KEY_PASSWORD="your-key-password"
```

The signed APK is written to `app/build/outputs/apk/release/`. If no signing variables are present, Gradle still builds the release variant but its APK is unsigned and cannot be installed until signed. The GitHub Actions workflow verifies both build variants and retains their APKs as an artifact.
