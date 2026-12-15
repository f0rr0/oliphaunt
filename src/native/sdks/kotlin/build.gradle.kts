// The Spotless marker is only on the Plugin Portal. The implementation is mirrored on Maven Central.
buildscript {
    dependencies {
        classpath(libs.spotless.plugin)
    }
}

plugins {
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.detekt) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.multiplatform) apply false
    alias(libs.plugins.maven.publish) apply false
}
