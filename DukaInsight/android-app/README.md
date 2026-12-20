# DukaInsight Android app

This native Android app opens <https://duka-insight.vercel.app/> in a secure WebView. Sign-in, sales, administrator access, and the saved light/dark display preference use the existing service and PostgreSQL database. The app requires an internet connection, supports CSV file selection, and saves exported CSV reports through Android's file picker.

From the project root, build and install the release APK with PowerShell:

```powershell
cd android-app\android
.\gradlew.bat assembleRelease
adb install -r app\build\outputs\apk\release\app-release.apk
```

The APK is signed with the Android debug key for direct testing. Each update increments the Android version code so it can replace an earlier test build. Configure a production signing key before publishing to an app store.
