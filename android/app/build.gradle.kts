import java.util.Properties

plugins {
    id("com.android.application")
}

// 读取签名配置（android/keystore.properties，由 tools/make-keystore.mjs 生成）
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) {
        keystorePropsFile.inputStream().use { load(it) }
    }
}
val hasReleaseKey = keystoreProps.getProperty("storeFile")?.let {
    rootProject.file(it).exists()
} == true

android {
    namespace = "com.strongertrain.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.strongertrain.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 23
        versionName = "0.2.10"
        resourceConfigurations += listOf("zh", "en")
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("stronger") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        debug {
            // 调试包也用同一把钥匙签名，避免换包时必须卸载（卸载会丢数据）
            if (hasReleaseKey) signingConfig = signingConfigs.getByName("stronger")
            isMinifyEnabled = false
        }
        release {
            if (hasReleaseKey) signingConfig = signingConfigs.getByName("stronger")
            isMinifyEnabled = false          // 不混淆：WebView 桥方法名必须保持
            isShrinkResources = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = false
    }

    // 资源只有一份，不需要按语言/密度拆分
    androidResources {
        // body.bin 已经是二进制大文件，压缩后体积更小；WebViewAssetLoader 会自动解压
        noCompress += listOf("gif")
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            // Robolectric 把 android-all 下载到 ${user.home}/.m2，本机 user.home 不可写，
            // 这里给测试 JVM 换一个工程内的 home 目录
            val rhome = rootProject.layout.projectDirectory.dir(".robolectric-home").asFile
            rhome.mkdirs()
            it.systemProperty("user.home", rhome.absolutePath)
            it.systemProperty("robolectric.offline", "false")
            it.maxHeapSize = "2048m"
        }
    }

    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module", "DebugProbesKt.bin")
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.13")
    testImplementation("androidx.test:core:1.6.1")
}
