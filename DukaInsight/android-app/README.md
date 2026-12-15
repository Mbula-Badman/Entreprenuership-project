# DukaInsight Android app

This native Android app opens the deployed DukaInsight service in a secure WebView. Sign-in, sales, and administrator access use the existing server and PostgreSQL database. The app requires an internet connection and supports CSV file selection.

From the project root, build and install the release APK with PowerShell:

```powershell
cd android-app\android
.\gradlew.bat assembleRelease
adb install -r app\build\outputs\apk\release\app-release.apk
```

The APK is signed with the Android debug key for direct testing. Configure a production signing key before publishing to an app store.
