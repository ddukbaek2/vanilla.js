//==============================================================================
// 툰 후처리 FXAA 와 대비 적응 샤픈의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonfxaachrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 MSAA 없이 기운 상자를 ToonPostProcess 로 그린다.
// - FXAA 를 켜지 않으면 setFxaa 를 부르지 않은 후처리와 화소가 같고, 켰다 끄면 다시 같다.
// - FXAA 를 켜면 모서리 둘레 화소만 바뀌고(바탕 한가운데와 상자 면 한가운데는 그대로), 계단의 중간 밝기 화소가 는다.
// - 샤픈 세기를 주면 FXAA 만 켠 것과 다르다. 출력 사각형(viewport)을 주면 그 밖의 화소는 건드리지 않는다.
//   SCREEN_DUMP_PATH 를 주면 찍은 그림을 .rgba 로 남긴다. (화면 견주기)
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = process.env.TOON_FXAA_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>fxaa</title><body><canvas id=\"canvas\" width=\"320\" height=\"200\"></canvas></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let captures = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	captures = await page.evaluate(async () => {
		const { ToonRenderer, ToonPostProcess, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#e0a050", { hasOutline: false });
		const mesh = renderer.createMesh(builder.readArrays());
		const camera = new Camera3D();
		camera.setPerspective(0.7, 0.1, 50);
		camera.setAspectRatio(320 / 200);
		camera.lookAt(Vector3.create(1.6, 1.1, 2.6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const readFrame = (postProcess, viewport) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, 320, 200);
			webGL2RenderingContext.clearColor(1, 0, 1, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
			renderer.setHdrOutput(postProcess.getUseFloatColor());
			postProcess.begin([0.15, 0.18, 0.24]);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(mesh, Matrix4.createRotationY(0.37));
			renderer.endFrame();
			postProcess.end(null, viewport);
			const pixels = new Uint8Array(320 * 200 * 4);
			webGL2RenderingContext.readPixels(0, 0, 320, 200, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		const full = [0, 0, 320, 200];
		const result = {};
		const plainPostProcess = new ToonPostProcess(webGL2RenderingContext, 320, 200, { sampleCount: 0 });
		result.plain = readFrame(plainPostProcess, full);
		const postProcess = new ToonPostProcess(webGL2RenderingContext, 320, 200, { sampleCount: 0 });
		postProcess.setFxaa(false, 0.5);
		result.off = readFrame(postProcess, full);
		postProcess.setFxaa(true);
		result.fxaa = readFrame(postProcess, full);
		result.state = [postProcess.isFxaaEnabled(), postProcess.getSharpenStrength()];
		postProcess.setFxaa(true, 0.5);
		result.sharpen = readFrame(postProcess, full);
		result.sharpenState = [postProcess.isFxaaEnabled(), postProcess.getSharpenStrength()];
		postProcess.setFxaa(false);
		result.offAgain = readFrame(postProcess, full);
		const smallPostProcess = new ToonPostProcess(webGL2RenderingContext, 160, 100, { sampleCount: 0 });
		smallPostProcess.setFxaa(true, 0.5);
		result.viewport = readFrame(smallPostProcess, [80, 50, 160, 100]);
		postProcess.destroy();
		plainPostProcess.destroy();
		smallPostProcess.destroy();
		result.error = webGL2RenderingContext.getError();
		return result;
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

check(captures.error === 0, "GL 오류 없음 (" + captures.error + ")");
const width = 320;
const height = 200;
const countDifferent = (first, second) => {
	let count = 0;
	for (let index = 0; index < first.length; index += 4) {
		if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
			count++;
		}
	}
	return count;
};
// 이웃 여덟이 모두 자기와 같은 화소인지. (모서리에서 먼 평평한 곳)
const isFlat = (pixels, pixelX, pixelY) => {
	const index = (pixelY * width + pixelX) * 4;
	for (let offsetY = -2; offsetY <= 2; offsetY++) {
		for (let offsetX = -2; offsetX <= 2; offsetX++) {
			const other = ((pixelY + offsetY) * width + pixelX + offsetX) * 4;
			if (pixels[other] !== pixels[index] || pixels[other + 1] !== pixels[index + 1] || pixels[other + 2] !== pixels[index + 2]) {
				return false;
			}
		}
	}
	return true;
};
check(countDifferent(captures.plain, captures.off) === 0, "FXAA 를 켜지 않으면 setFxaa 를 부르지 않은 후처리와 화소가 같음");
check(countDifferent(captures.off, captures.offAgain) === 0, "켰다 끄면 다시 같음");
check(captures.state[0] === true && captures.state[1] === 0 && captures.sharpenState[1] === 0.5, "isFxaaEnabled, getSharpenStrength 값");
const fxaaDifference = countDifferent(captures.off, captures.fxaa);
let flatChanged = 0;
let flatCount = 0;
let changedNearEdge = 0;
for (let pixelY = 2; pixelY < height - 2; pixelY++) {
	for (let pixelX = 2; pixelX < width - 2; pixelX++) {
		const index = (pixelY * width + pixelX) * 4;
		const isChanged = captures.off[index] !== captures.fxaa[index] || captures.off[index + 1] !== captures.fxaa[index + 1] || captures.off[index + 2] !== captures.fxaa[index + 2];
		if (isFlat(captures.off, pixelX, pixelY)) {
			flatCount++;
			if (isChanged) {
				flatChanged++;
			}
		}
		else if (isChanged) {
			changedNearEdge++;
		}
	}
}
console.log("  FXAA: 바뀐 화소 " + fxaaDifference + " (모서리 둘레 " + changedNearEdge + ", 평평한 곳 " + flatChanged + " / " + flatCount + ")");
check(changedNearEdge > 100, "FXAA 를 켜면 모서리 둘레 화소가 바뀜 (" + changedNearEdge + ")");
check(flatChanged === 0, "평평한 곳(바탕과 면 한가운데)은 그대로 (" + flatChanged + ")");
const sharpenDifference = countDifferent(captures.fxaa, captures.sharpen);
console.log("  샤픈 0.5: FXAA 만 켠 것과 다른 화소 " + sharpenDifference);
check(sharpenDifference > 50, "샤픈 세기를 주면 FXAA 만 켠 것과 다름 (" + sharpenDifference + ")");
let outsideTouched = 0;
let insideMagenta = 0;
for (let pixelY = 0; pixelY < height; pixelY++) {
	for (let pixelX = 0; pixelX < width; pixelX++) {
		const index = (pixelY * width + pixelX) * 4;
		const isMagenta = captures.viewport[index] === 255 && captures.viewport[index + 1] === 0 && captures.viewport[index + 2] === 255;
		const isInside = pixelX >= 80 && pixelX < 240 && pixelY >= 50 && pixelY < 150;
		if (!isInside && !isMagenta) {
			outsideTouched++;
		}
		if (isInside && isMagenta) {
			insideMagenta++;
		}
	}
}
check(outsideTouched === 0 && insideMagenta === 0, "출력 사각형 밖은 그대로, 안은 모두 그림 (" + outsideTouched + ", " + insideMagenta + ")");
if (process.env.SCREEN_DUMP_PATH) {
	for (const name of ["off", "fxaa", "sharpen", "viewport"]) {
		fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_" + name + ".rgba", Buffer.from(captures[name]));
	}
}
console.log("툰 FXAA 크롬 시험 통과 (" + checkCount + " 검사)");
