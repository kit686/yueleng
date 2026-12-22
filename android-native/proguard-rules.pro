# Keep all 乐棱 JNI bridge classes, native edge halo overlay renderer, and Android services intact under R8
-keep class studio.yueleng.player.YuelengNativeBridge { *; }
-keep class studio.yueleng.player.EdgeHaloTelemetryState { *; }
-keep class studio.yueleng.player.EdgeHaloGLRenderer { *; }
-keep class studio.yueleng.player.EdgeHaloOverlayService { *; }
-keep class studio.yueleng.player.PlaybackForegroundService { *; }
-keep class studio.yueleng.player.EdgeHaloTileService { *; }
-keep class studio.yueleng.player.MainActivity { *; }
-keepclassmembers class * {
    @androidx.annotation.Keep *;
}
-keepclasseswithmembernames class * {
    native <methods>;
}
