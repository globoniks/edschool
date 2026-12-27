# Android and iOS apps

The apps are the existing frontend wrapped with [Capacitor](https://capacitorjs.com) 8.
One app serves every role: parents, teachers, drivers and admins sign in and get
their own screens. A change to `frontend/src` reaches the website and both apps.

What the apps do that the website cannot:

- **Driver GPS keeps sharing** with the screen off or another app open.
- **Exports open the share sheet** (save to Files or Drive, WhatsApp, print).
- They start at the login screen, and the Android Back button works as expected.

## One-time setup

- Node 22 or newer
- **Android:** Android Studio with SDK 36. Use the JDK 21 bundled with it, e.g. in
  Git Bash: `export JAVA_HOME="/c/Program Files/Android/Android Studio/jbr"`
- **iOS:** a Mac with Xcode 26. iOS apps cannot be built on Windows.

Create `frontend/.env.native.local` (not committed):

```
VITE_API_URL="https://your-domain/api"
```

It must be the full address: inside the app, `/api` would point at the phone itself.

## Server settings

If the backend sets `CORS_ORIGIN`, add the apps to it, or every request from them
is refused:

```
CORS_ORIGIN=https://your-domain,https://localhost,capacitor://localhost
```

`https://localhost` is the Android app and `capacitor://localhost` the iOS app.

## Build and run

From `frontend/`:

| Command | What it does |
|---|---|
| `npm run app:sync` | Builds the web code and copies it into both apps. Run after every change. |
| `npm run app:android` | Opens Android Studio. Press Run. |
| `npm run app:ios` | Opens Xcode (Mac only). |
| `npm run app:icons` | Regenerates app icons from the brand logo. |

Without Android Studio: `cd android && ./gradlew assembleDebug`. The APK is written
to `android/app/build/outputs/apk/debug/`.

### Testing against a backend on your computer

Set `VITE_API_URL="http://10.0.2.2:3001/api"` for the Android emulator, or your
computer's network address for a real phone, then run `npm run app:sync`.
Only debug builds accept `http`; release builds stop with an error.

## Release for Google Play

1. Create an upload key once. **Back it up** outside the repository:

   ```
   keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Put `upload.jks` in `frontend/android/` and create `frontend/android/keystore.properties`.
   Git ignores both.

   ```
   storeFile=upload.jks
   storePassword=...
   keyAlias=upload
   keyPassword=...
   ```

3. Raise `versionCode` in `frontend/android/app/build.gradle`. Play rejects a repeat.
4. Run `npm run app:sync`, then `cd android && ./gradlew bundleRelease`. Upload
   `android/app/build/outputs/bundle/release/app-release.aab`.

Play will ask for a privacy policy, a data safety form, a test login, and a
declaration (with a short video) of why the app uses a location foreground service:
drivers share the bus position with the school and parents during a trip.

## An app for a single school

Add these to `.env.native.local`, then run `npm run app:sync`:

```
VITE_APP_ID="com.sunriseschool.app"
VITE_BRAND_NAME="Sunrise Public School"
VITE_BRAND_SHORT_NAME="Sunrise"
```

For its icon: `npm run app:icons -- path/to/logo.png "#0b5d3a"`.

Android picks up the id and name by itself. On iOS, also change the Bundle Identifier
and Display Name in Xcode. **The id can never change after the first store release.**

## Not included yet

- **Push notifications.** The website uses web push, which does not exist inside the
  apps. They need a Firebase project (and an Apple developer account for iOS), plus
  a place on the backend to store device tokens and send to them.
- **Offline use.** The apps need a connection to show data.
- **Google Maps key.** A key restricted by website must also allow `https://localhost`
  and `capacitor://localhost`.
