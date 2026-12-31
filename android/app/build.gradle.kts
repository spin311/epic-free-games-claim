import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val extensionDir: Directory = rootProject.layout.projectDirectory.dir("../wxt-dev-wxt")
val extensionAssets: Provider<Directory> = layout.buildDirectory.dir("extension")

// The app runs the extension's own store code, so its build starts with the extension's.
val buildExtension by tasks.registering(Exec::class) {
    workingDir(extensionDir)
    commandLine("npm", "run", "build")
    inputs.files(
        extensionDir.asFileTree.matching {
            include("entrypoints/**", "public/**", "wxt.config.ts", "package-lock.json")
            exclude("**/*.test.ts", "**/*.test.tsx", "entrypoints/tests/**")
        },
    )
    outputs.dir(extensionDir.dir("dist/chrome-mv3"))
}

val prepareExtensionAssets by tasks.registering(Exec::class) {
    dependsOn(buildExtension)
    workingDir(extensionDir)
    commandLine("node", "android-app/buildAssets.mjs", extensionAssets.get().asFile.path)
    inputs.files(
        extensionDir.asFileTree.matching {
            include("android-app/**", "entrypoints/**", "dist/chrome-mv3/**", "package-lock.json")
            exclude("**/*.test.ts", "entrypoints/tests/**")
        },
    )
    outputs.dir(extensionAssets)
}

android {
    namespace = "com.spin311.freegameclaimer"
    compileSdk {
        version = release(37) {
            minorApiLevel = 2
        }
    }

    defaultConfig {
        applicationId = "com.spin311.freegameclaimer"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }

    androidResources {
        localeFilters += listOf("en", "es", "b+es+419", "fr", "it", "pl", "pt-rBR", "sl", "vi", "zh-rCN", "zh-rTW")
    }

    flavorDimensions += "claiming"
    productFlavors {
        create("full") {
            dimension = "claiming"
            buildConfigField("String", "CLAIM_STORES", "\"Epic Games\"")
        }
        // Lists and notifies only: no claiming, no store sign-in, no WebView.
        create("listing") {
            dimension = "claiming"
        }
    }

    sourceSets {
        getByName("main") {
            assets.srcDir(extensionAssets.get().dir("listing/assets").asFile)
            res.srcDir(extensionAssets.get().dir("res").asFile)
        }
        getByName("full") {
            assets.srcDir(extensionAssets.get().dir("claim/assets").asFile)
        }
    }

    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
            // The one to download when in doubt.
            isUniversalApk = true
        }
    }

    // Without the key (CI, contributors) a release build stays unsigned.
    val keystore = providers.environmentVariable("FGC_KEYSTORE").orNull
    if (keystore != null) signingConfigs.create("release") {
        storeFile = file(keystore)
        storePassword = providers.environmentVariable("FGC_KEYSTORE_PASSWORD").get()
        keyAlias = "free-game-claimer"
        keyPassword = storePassword
    }

    buildTypes {
        debug {
            // Beside the released app, with its own data; the emulator tests build it under another name again.
            applicationIdSuffix = providers.gradleProperty("debugIdSuffix").getOrElse(".debug")
        }
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    // A release claims only on stores where a real claim has worked in the app. Debug builds try them all.
    androidComponents.onVariants(androidComponents.selector().withBuildType("debug").withFlavor("claiming" to "full")) { variant ->
        val all = com.android.build.api.variant.BuildConfigField("String", "\"Epic Games,Prime Gaming,Steam,GOG,IndieGala\"", null)
        variant.buildConfigFields?.put("CLAIM_STORES", all)
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        warningsAsErrors = false
        abortOnError = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

tasks.named("preBuild") {
    dependsOn(prepareExtensionAssets)
}

tasks.withType<Test>().configureEach {
    // The app sends Luna's own Origin, which the JVM's HTTP client otherwise drops; Android's doesn't.
    systemProperty("sun.net.http.allowRestrictedHeaders", "true")
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.compose)
    implementation(libs.work)
    implementation(libs.browser)
    implementation(libs.coroutines.android)
    implementation(libs.serialization.json)
    implementation(libs.coil.compose)
    implementation(libs.coil.network)
    implementation(libs.quickjs)
    "fullImplementation"(libs.webkit)

    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
}
