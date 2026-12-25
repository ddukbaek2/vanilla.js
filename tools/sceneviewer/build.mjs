//==============================================================================
// 씬 뷰어 단일 HTML 빌드. (서버 없이 file:// 로 바로 실행 가능한 한 파일, 기본 씬 셋까지 든다)
// - 실행: node tools/sceneviewer/build.mjs
//==============================================================================
import { execFileSync } from "child_process";
import { readFileSync, writeFileSync, unlinkSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const bundlePath = join(scriptDirectory, "sceneviewer.bundle.js");
const outputPath = join(scriptDirectory, "sceneviewer.html");

// 뷰어 + 엔진을 IIFE 로 번들. (file:// 에서는 ES 모듈 import 가 막히므로 인라인이 필요, 기본 씬은 글 그대로 넣는다)
execFileSync("esbuild", [
	join(scriptDirectory, "sceneviewer.js"),
	"--bundle",
	`--outfile=${bundlePath}`,
	"--format=iife",
	"--keep-names",
	"--loader:.json=text",
], { stdio: "inherit", shell: true });

// 엔진 라이선스 한 줄. (묶음 build/vanilla.js, vanilla.min.js 머리와 같은 글, README 의 esbuild 명령)
const licenseBanner = "/*! vanilla.js | (c) 2026 vanillapunch | MIT License | https://github.com/ddukbaek2/vanilla.js/blob/release/LICENSE | Third-party notices: https://github.com/ddukbaek2/vanilla.js/blob/release/THIRD_PARTY_LICENSES.md */";
const bundleSource = licenseBanner + "\n" + readFileSync(bundlePath, "utf-8");
const htmlText = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>vanilla.js - Scene Viewer</title>
<link rel="icon" href="./favicon.svg" type="image/svg+xml">
<style>
	html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; overflow: hidden; background: #1e1e1e; color: #ccc; font-family: sans-serif; }
</style>
</head>
<body>
<script>
${bundleSource}
</script>
</body>
</html>
`;
writeFileSync(outputPath, htmlText);
unlinkSync(bundlePath);
console.log("built:", outputPath, `(${(htmlText.length / 1024 / 1024).toFixed(2)} MB)`);
