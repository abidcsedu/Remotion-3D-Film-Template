// Remotion CLI configuration. https://remotion.dev/docs/config
import { Config } from "@remotion/cli/config";

Config.setEntryPoint("src/index.ts");
// WebGL through ANGLE on the real GPU (Metal on macOS, D3D on Windows). The software fallback
// (SwiftShader) also works but is many times slower; on a GPU-less Linux box use --gl=swiftshader.
Config.setChromiumOpenGlRenderer("angle");
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(95);
Config.setCodec("h264");
// 18 is visually lossless for this kind of image; lower it (e.g. 15) for a master, raise it for drafts
Config.setCrf(18);
Config.setPixelFormat("yuv420p");
Config.setOverwriteOutput(true);
