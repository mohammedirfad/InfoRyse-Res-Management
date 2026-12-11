# InfoRyse Android printer host

This small Android host loads the production InfoRyse web app and exposes a narrowly scoped Veer print bridge. It is required because a normal browser or Vercel function cannot use Android Bluetooth APIs.

## Build and install

1. Open the `android-printer` folder in Android Studio (JDK 17 and Android SDK 35 are required) and let Gradle sync the AndroidX WebKit dependency.
2. Connect an Android 8.0+ tablet/phone by USB and run the `app` configuration, or build a signed APK from Android Studio.
3. In Android Settings → Bluetooth, pair the Veer printer. Open InfoRyse in the Android app, sign in, then use **Printer setup** on Orders or Kitchen Display.
4. Choose the paired device, Bluetooth Classic or Bluetooth LE mode, and 58 mm or 80 mm paper. Print a KOT from an order.

The first printer setup asks Android for its Nearby devices permission. Printer selection is stored only in this app's private preferences. The Bluetooth address is never sent to the web server.

## Integration and safety

- `app/libs/printerlibs.jar` came from the client-provided Veer archive. Keep the archive and SDK license/redistribution terms with the project.
- The WebView loads only `https://app.inforyse.com` and the bridge accepts messages only from that exact origin and the main frame.
- The bridge accepts bounded, structured KOT fields; it does not accept raw ESC/POS bytes, arbitrary URLs, or network printer addresses.
- Browser users keep the existing adaptive print dialog. Direct SDK printing is available only inside this Android host.
- Bluetooth devices must already be paired in Android Settings. This avoids broad device scanning and keeps pairing under Android's system UI.

## Current boundaries

This is an Android host, not an APK checked in as a build artifact. The repository environment did not include Android Studio, Gradle, an Android SDK, or the physical Veer printer, so the app must still be built and exercised on the customer's Android device and printer. The bundled Veer Java SDK is old; confirm its Bluetooth Classic/BLE mode against the exact printer model before rollout.
