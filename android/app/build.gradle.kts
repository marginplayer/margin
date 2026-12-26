plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Passed by the "Android app" GitHub workflow: -PmarginVersion=0.1.12 -PmarginBuild=42
val marginVersion = (project.findProperty("marginVersion") as String?) ?: "0.0.0"
val marginBuild = (project.findProperty("marginBuild") as String?)?.toIntOrNull() ?: 1

// Every build must be signed with the same key, or Android refuses to install a
// new version over the old one. The workflow writes the key from the repository
// secrets to a file and gives its path here; without it the build is signed with
// a throwaway debug key (fine for a first try, but updates then need a reinstall).
val keystorePath: String? = System.getenv("MARGIN_KEYSTORE")?.takeIf { it.isNotBlank() && file(it).exists() }

android {
    namespace = "com.marginplayer.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.marginplayer.app"
        minSdk = 26
        targetSdk = 35
        versionCode = marginBuild
        versionName = marginVersion
    }

    signingConfigs {
        if (keystorePath != null) {
            create("margin") {
                storeFile = file(keystorePath)
                storeType = "pkcs12"
                storePassword = System.getenv("MARGIN_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("MARGIN_KEY_ALIAS")
                keyPassword = System.getenv("MARGIN_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // no shrinking: it would strip the methods the web pages call (@JavascriptInterface)
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (keystorePath != null) "margin" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.media:media:1.7.0")
}
