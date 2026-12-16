plugins {
    id("com.android.application")
}

android {
    namespace = "com.dukainsight.dukainsight_app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.dukainsight.dukainsight_app"
        minSdk = 23
        targetSdk = 35
        versionCode = 3
        versionName = "1.2.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}
