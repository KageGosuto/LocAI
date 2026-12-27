import groovy.json.JsonSlurper

plugins { id("com.android.application") }

// The app carries the same version as the desktop program. The test of the update builds one with another number.
val release = findProperty("locaiVersion")?.toString() ?: (JsonSlurper().parse(rootDir.resolve("../package.json")) as Map<*, *>)["version"].toString()
val pages = rootDir.resolve("../dist-phone")

android {
    namespace = "app.locai.phone"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.locai.phone"
        minSdk = 29
        targetSdk = 36
        versionName = release
        versionCode = release.split(".").map { it.toInt() }.let { (a, b, c) -> a * 1_000_000 + b * 1_000 + c }
    }
    // The key never belongs in this repository. Without these four the release build comes out unsigned.
    val store = System.getenv("LOCAI_KEYSTORE")
    if (!store.isNullOrEmpty()) signingConfigs.create("own") {
        storeFile = file(store)
        storePassword = System.getenv("LOCAI_KEYSTORE_PASSWORD")
        keyAlias = System.getenv("LOCAI_KEY_ALIAS")
        keyPassword = System.getenv("LOCAI_KEY_PASSWORD")
    }
    // Phones have ARM processors. The emulator for the tests doesn't.
    defaultConfig { ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") } }
    buildTypes { debug { ndk { abiFilters += "x86_64" } }; release { isMinifyEnabled = false; signingConfig = signingConfigs.findByName("own") } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    sourceSets["main"].assets.srcDir(pages)
    buildFeatures { buildConfig = true }
    packaging { jniLibs.useLegacyPackaging = true; resources.excludes += "META-INF/{AL2.0,LGPL2.1}" }
    dependenciesInfo { includeInApk = false; includeInBundle = false }
}
tasks.named("preBuild") { doFirst { check(pages.resolve("index.html").exists()) { "Run npm run build:phone first. It makes the pages that the app shows." } } }

dependencies {
    testImplementation("junit:junit:4.13.2")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("computer.iroh:iroh-android:2.0.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.9.0")
}
