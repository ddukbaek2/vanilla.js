//==============================================================================
// 툰 림 그늘, 역광, 매트캡 꼴의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonedgematcapchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 구를 화면 세 칸에 하나씩 그리고 가운데 칸을 본다. 바탕빛(하늘, 땅)과 채움 빛, 하이라이트는 0 이다.
// - 끈 값은 화소가 그대로다: 세기 0 의 림 그늘, 색 0 의 역광, 기본값만 준 매트캡 꼴, 매트캡 텍스처 없이 준 매트캡 전용 노멀 맵은 주지 않은 그리기와 같다.
// - 림 그늘: 앞 해의 흰 구에서 가장자리만 어두워진다. (가운데 반지름 25 화소 안은 그대로, 밝아진 화소 없음)
//   범위를 -1 로 내리면 온 면이 그늘이라 가운데 화소는 끈 화소 x mix(1, 색, 세기)^(1 / 2.2) 다.
// - 역광: 검은 구에 해가 앞이면(지향성 1) 화소가 그대로고, 해가 뒤면 가장자리가 켜진다. 시선 영향도 0 이면 가운데 화소가 역광 색 c 의 255 x c^(1 / 2.2) 다.
//   지향성 0 이면 해가 앞이어도 켜진다. 안쪽이 보이는 반구(면 가리기를 끈 그리기)의 뒷면은 isBackfaceDisabled 가 true 면 그대로, false 면 역광 색이다.
// - 매트캡 꼴: 5 x 5 띠 매트캡(텍셀 (u 띠, v 띠) 의 색이 (u 띠 x 60, v 띠 x 60, 128))을 더하기로 검은 구에 얹어 가운데와 오른쪽(x 276) 탐침의 띠를 본다.
//   UV 배 2 와 돌림 π 는 오른쪽 탐침의 띠를 바꾸고 가운데는 그대로, 흐림 3 은 8 x 8 바둑판의 마지막 밉(평균 150)을 읽는다.
//   카메라를 90 도 기울이면 기울임 고정이 매트캡을 월드에 붙여 오른쪽 탐침이 v 쪽 띠가 된다. (기울이지 않은 카메라에서는 그대로)
//   마스크 반전은 마스크가 없으면 매트캡을 없애고, 마스크 B 0 이면 마스크 없는 매트캡과 같다.
//   매트캡 전용 노멀 맵은 같은 텍스처를 표면 노멀 맵으로 준 그리기와 같은 매트캡이고(검은 구라 매트캡만 보인다), 배 0 은 노멀 맵 없음, UV 옮김은 읽는 텍셀을 바꾼다.
// - GL 오류가 없다. 탐침 화소는 러스트 판 tests/toonedgematcap.rs 와 같은 값이다.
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
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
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
		response.end("<!doctype html><title>toon edge matcap</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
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
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonMatcapBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 480;
		const height = 200;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const createMesh = (geometry, color, transform) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, transform, color, { hasOutline: false });
			return renderer.createMesh(builder.readArrays());
		};
		const sphereGeometry = createSphereGeometry(0.62, 48, 24);
		const whiteMesh = createMesh(sphereGeometry, "#ffffff", Matrix4.createIdentity());
		const blackMesh = createMesh(sphereGeometry, "#000000", Matrix4.createIdentity());
		// 위쪽 반구를 X 축으로 -π/2 돌려 열린 쪽이 카메라(+Z)를 본다. (가운데 화소는 안쪽 뒷면)
		const bowlMesh = createMesh(createSphereGeometry(0.62, 48, 12, Math.PI / 2), "#000000", Matrix4.createRotationX(-Math.PI / 2));
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		// 90 도 기울인 카메라. (화면 위가 월드 +X, 화면 오른쪽이 월드 -Y)
		const rolledViewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4.4), Vector3.create(0, 0, 0), Vector3.create(1, 0, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, width / height, 0.1, 50);
		// 텍스처 짓기. (텍셀 줄)
		const createTexture = (textureWidth, rowList, options) => {
			const data = new Uint8Array(rowList.flat(2));
			return renderer.createTexture({ width: textureWidth, height: rowList.length, data: data }, options);
		};
		const nearestColor = { isMipmapped: false, isRepeated: false, isFiltered: false, isColorData: true };
		const nearestData = { isMipmapped: false, isRepeated: true, isFiltered: false, isColorData: false };
		const bandTexture = createTexture(5, [0, 1, 2, 3, 4].map((vBand) => [0, 1, 2, 3, 4].map((uBand) => [uBand * 60, vBand * 60, 128, 255])), nearestColor);
		const checkerTexture = createTexture(8, [0, 1, 2, 3, 4, 5, 6, 7].map((row) => [0, 1, 2, 3, 4, 5, 6, 7].map((column) => (row + column) % 2 === 0 ? [240, 240, 240, 255] : [60, 60, 60, 255])), { isMipmapped: true, isRepeated: true, isFiltered: true, isColorData: true });
		const maskTexture = createTexture(1, [[[255, 255, 0, 255]]], nearestData);
		// 접선 공간 노멀 (0.4, 0, 0.917) 과 (-0.4, 0, 0.917). (가운데 화소의 u 는 0 근처라 넷 가운데 첫 텍셀을 읽는다)
		const tiltPositive = [179, 128, 244, 255];
		const tiltNegative = [77, 128, 244, 255];
		const tiltTexture = createTexture(1, [[tiltPositive]], nearestData);
		const stripTexture = createTexture(4, [[tiltPositive, tiltNegative, tiltPositive, tiltPositive]], nearestData);
		const baseOptions = { rimScale: 0, hasOutline: false };
		const readFrame = (mesh, optionsList, frameViewMatrix = viewMatrix) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(frameViewMatrix, projectionMatrix);
			optionsList.forEach((options, index) => {
				renderer.drawMesh(mesh, Matrix4.createTranslation(-1.6 + 1.6 * index, 0, 0), Object.assign({}, baseOptions, options));
			});
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 세 칸에 같은 꼴.
		const readSame = (mesh, options, frameViewMatrix = viewMatrix) => {
			return readFrame(mesh, [options, options, options], frameViewMatrix);
		};
		// 칸마다 다른 화소 수. (칸 0, 1, 2 는 x 0 ~ 179, 180 ~ 299, 300 ~ 479)
		const readColumn = (pixelX) => {
			return pixelX < 180 ? 0 : (pixelX < 300 ? 1 : 2);
		};
		const countDifferences = (first, second) => {
			const differentCounts = [0, 0, 0];
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
						differentCounts[readColumn(pixelX)]++;
					}
				}
			}
			return differentCounts;
		};
		// 가운데 칸의 다른 화소를 (240, 100) 에서 반지름 25 화소 안과 밖으로 나눠 센다. 밝아진 화소(RGB 합이 큰 것)도 센다.
		const countRing = (first, second) => {
			const counts = { inner: 0, outer: 0, brighter: 0 };
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 180; pixelX < 300; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					const firstSum = first[index] + first[index + 1] + first[index + 2];
					const secondSum = second[index] + second[index + 1] + second[index + 2];
					if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
						const distance = Math.hypot(pixelX + 0.5 - 240, pixelY + 0.5 - 100);
						if (distance < 25) {
							counts.inner++;
						}
						else {
							counts.outer++;
						}
						if (secondSum > firstSum) {
							counts.brighter++;
						}
					}
				}
			}
			return counts;
		};
		const readPixel = (pixels, pixelX, pixelY) => {
			const index = (pixelY * width + pixelX) * 4;
			return [pixels[index], pixels[index + 1], pixels[index + 2]];
		};
		const readCenter = (pixels) => readPixel(pixels, 240, 100);
		const readRight = (pixels) => readPixel(pixels, 276, 100);
		const frames = {};
		renderer.setSpecular(0, 16, 0);
		renderer.setRimLight([0, 0, 0], 0);
		// 림 그늘. (앞 해, 흰 구, 림 마스크를 쓰니 rimScale 1)
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const rimOptions = { rimScale: 1 };
		frames.rimPlain = readSame(whiteMesh, rimOptions);
		renderer.setRimShade([0.3, 0.5, 0.8], 0);
		frames.rimShadeZero = readSame(whiteMesh, rimOptions);
		renderer.setRimShade([0.3, 0.5, 0.8], 1, 0.5, 0.1, 1);
		frames.rimShadeEdge = readSame(whiteMesh, rimOptions);
		renderer.setRimShade([0.3, 0.5, 0.8], 0.5, -1, 0.1, 1);
		frames.rimShadeAll = readSame(whiteMesh, rimOptions);
		renderer.setRimShade([0.5, 0.5, 0.5], 0);
		// 역광. (검은 구, 역광은 림에 더하니 rimScale 1)
		const backlightColor = [0.9, 0.6, 0.3];
		frames.backPlain = readSame(blackMesh, rimOptions);
		renderer.setBacklight({ color: [0, 0, 0] });
		frames.backZero = readSame(blackMesh, rimOptions);
		renderer.setBacklight({ color: backlightColor });
		frames.backFront = readSame(blackMesh, rimOptions);
		renderer.setBacklight({ color: backlightColor, directivity: 0 });
		frames.backFrontUndirected = readSame(blackMesh, rimOptions);
		renderer.setLight([0, 0, 1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		renderer.setBacklight({});
		frames.backBehindPlain = readSame(blackMesh, rimOptions);
		renderer.setBacklight({ color: backlightColor });
		frames.backBehind = readSame(blackMesh, rimOptions);
		renderer.setBacklight({ color: backlightColor, viewInfluence: 0 });
		frames.backBehindFlat = readSame(blackMesh, rimOptions);
		// 안쪽 뒷면. (면 가리기를 끈 그리기, 범위 -1 은 모든 자리가 범위 안)
		const bowlOptions = { rimScale: 1, onBeforeDraw: (program, context) => context.disable(context.CULL_FACE) };
		renderer.setBacklight({});
		frames.bowlPlain = readSame(bowlMesh, bowlOptions);
		renderer.setBacklight({ color: backlightColor, border: -1 });
		frames.bowlDisabled = readSame(bowlMesh, bowlOptions);
		renderer.setBacklight({ color: backlightColor, border: -1, isBackfaceDisabled: false });
		frames.bowlEnabled = readSame(bowlMesh, bowlOptions);
		renderer.setBacklight({});
		// 매트캡 꼴. (앞 해, 검은 구에 더하기)
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const matcapOptions = { matcapTexture: bandTexture, matcapBlend: ToonMatcapBlend.add };
		const withMatcap = (options) => Object.assign({}, matcapOptions, options);
		frames.matcapNone = readSame(blackMesh, {});
		frames.matcapNormalOnly = readSame(blackMesh, { matcapNormalTexture: tiltTexture });
		frames.matcapPlain = readSame(blackMesh, matcapOptions);
		frames.matcapDefaults = readSame(blackMesh, withMatcap({ matcapBlur: 0, matcapUvScale: 1, matcapUvRotation: 0, isMatcapRollStabilized: false, isMatcapMaskInverted: false, matcapNormalScale: 1, matcapNormalUvTransform: [0, 0, 1, 1] }));
		frames.matcapScale = readSame(blackMesh, withMatcap({ matcapUvScale: 2 }));
		frames.matcapRotation = readSame(blackMesh, withMatcap({ matcapUvRotation: Math.PI }));
		frames.matcapBlurZero = readSame(blackMesh, { matcapTexture: checkerTexture, matcapBlend: ToonMatcapBlend.add });
		frames.matcapBlur = readSame(blackMesh, { matcapTexture: checkerTexture, matcapBlend: ToonMatcapBlend.add, matcapBlur: 3 });
		frames.matcapStableUnrolled = readSame(blackMesh, withMatcap({ isMatcapRollStabilized: true }));
		frames.matcapRolled = readSame(blackMesh, matcapOptions, rolledViewMatrix);
		frames.matcapRolledStable = readSame(blackMesh, withMatcap({ isMatcapRollStabilized: true }), rolledViewMatrix);
		frames.matcapInvertNoMask = readSame(blackMesh, withMatcap({ isMatcapMaskInverted: true }));
		frames.matcapInvertMaskZero = readSame(blackMesh, withMatcap({ isMatcapMaskInverted: true, maskTexture: maskTexture }));
		frames.matcapNormal = readSame(blackMesh, withMatcap({ matcapNormalTexture: tiltTexture }));
		frames.matcapSurfaceNormal = readSame(blackMesh, withMatcap({ normalTexture: tiltTexture }));
		frames.matcapNormalScaleZero = readSame(blackMesh, withMatcap({ matcapNormalTexture: tiltTexture, matcapNormalScale: 0 }));
		frames.matcapStrip = readSame(blackMesh, withMatcap({ matcapNormalTexture: stripTexture }));
		frames.matcapStripShift = readSame(blackMesh, withMatcap({ matcapNormalTexture: stripTexture, matcapNormalUvTransform: [0.375, 0, 1, 1] }));
		const error = webGL2RenderingContext.getError();
		return {
			error: error,
			rimShadeZero: countDifferences(frames.rimPlain, frames.rimShadeZero),
			rimShadeEdge: countRing(frames.rimPlain, frames.rimShadeEdge),
			rimPlainCenter: readCenter(frames.rimPlain),
			rimShadeAllCenter: readCenter(frames.rimShadeAll),
			backZero: countDifferences(frames.backPlain, frames.backZero),
			backFront: countDifferences(frames.backPlain, frames.backFront),
			backFrontUndirected: countRing(frames.backPlain, frames.backFrontUndirected),
			backBehind: countRing(frames.backBehindPlain, frames.backBehind),
			backBehindFlatCenter: readCenter(frames.backBehindFlat),
			bowlPlainCenter: readCenter(frames.bowlPlain),
			bowlDisabledCenter: readCenter(frames.bowlDisabled),
			bowlEnabledCenter: readCenter(frames.bowlEnabled),
			bowlDisabled: countDifferences(frames.bowlPlain, frames.bowlDisabled),
			bowlEnabled: countDifferences(frames.bowlPlain, frames.bowlEnabled),
			matcapNormalOnly: countDifferences(frames.matcapNone, frames.matcapNormalOnly),
			matcapDefaults: countDifferences(frames.matcapPlain, frames.matcapDefaults),
			matcapScale: countDifferences(frames.matcapPlain, frames.matcapScale),
			matcapRotation: countDifferences(frames.matcapPlain, frames.matcapRotation),
			matcapBlur: countDifferences(frames.matcapBlurZero, frames.matcapBlur),
			matcapStableUnrolled: countDifferences(frames.matcapPlain, frames.matcapStableUnrolled),
			matcapRolledStable: countDifferences(frames.matcapRolled, frames.matcapRolledStable),
			matcapInvertNoMask: countDifferences(frames.matcapNone, frames.matcapInvertNoMask),
			matcapInvertMaskZero: countDifferences(frames.matcapPlain, frames.matcapInvertMaskZero),
			matcapSurfaceNormal: countDifferences(frames.matcapNormal, frames.matcapSurfaceNormal),
			centerList: ["matcapPlain", "matcapScale", "matcapRotation", "matcapBlur", "matcapNormal", "matcapNormalScaleZero", "matcapStrip", "matcapStripShift"].map((name) => readCenter(frames[name])),
			rightList: ["matcapPlain", "matcapScale", "matcapRotation", "matcapRolled", "matcapRolledStable"].map((name) => readRight(frames[name])),
		};
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

// 화소가 셈한 값과 채널마다 1 안인지.
const isNear = (pixel, expected) => {
	return pixel.every((value, channel) => System.Math.abs(value - expected[channel]) <= 1);
};
// 화소를 글로. (정수면 정수, 아니면 소수 한 자리)
const formatPixel = (pixel) => {
	return "(" + pixel.map((value) => System.Number.isInteger(value) ? String(value) : value.toFixed(1)).join(", ") + ")";
};
// 선형 색 c 의 감마 화소. (255 x c^(1 / 2.2))
const readGammaPixel = (color) => {
	return color.map((value) => 255 * System.Math.pow(value, 1 / 2.2));
};
// 띠 매트캡 텍셀 (u 띠, v 띠) 의 화소.
const readBandPixel = (uBand, vBand) => {
	return [uBand * 60, vBand * 60, 128];
};
const formatRing = (counts) => {
	return "안 " + counts.inner + ", 밖 " + counts.outer + ", 밝아짐 " + counts.brighter;
};

check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
console.log("  림 그늘: 세기 0 과 끔 " + result.rimShadeZero.join(", ") + ", 가장자리 " + formatRing(result.rimShadeEdge));
check(result.rimShadeZero.every((count) => count === 0), "세기 0 의 림 그늘은 화소가 그대로");
check(result.rimShadeEdge.inner === 0 && result.rimShadeEdge.outer > 500 && result.rimShadeEdge.brighter === 0, "림 그늘은 가장자리만 어둡게 함");
const rimShadeExpected = result.rimPlainCenter.map((value, channel) => value * System.Math.pow(1 + ([0.3, 0.5, 0.8][channel] - 1) * 0.5, 1 / 2.2));
console.log("  림 그늘 범위 -1 세기 0.5 가운데 " + formatPixel(result.rimShadeAllCenter) + " (셈 " + formatPixel(rimShadeExpected) + ", 끈 가운데 " + formatPixel(result.rimPlainCenter) + ")");
check(isNear(result.rimPlainCenter, [255, 255, 255]), "끈 흰 구 가운데는 흰색");
check(isNear(result.rimShadeAllCenter, rimShadeExpected), "온 면 림 그늘의 가운데 화소는 끈 화소 x mix(1, 색, 세기)^(1 / 2.2)");

const backlightExpected = readGammaPixel([0.9, 0.6, 0.3]);
console.log("  역광: 색 0 과 끔 " + result.backZero.join(", ") + ", 해 앞 " + result.backFront.join(", ") + ", 해 앞 지향성 0 " + formatRing(result.backFrontUndirected) + ", 해 뒤 " + formatRing(result.backBehind) + ", 시선 영향도 0 가운데 " + formatPixel(result.backBehindFlatCenter) + " (셈 " + formatPixel(backlightExpected) + ")");
check(result.backZero.every((count) => count === 0), "색 0 의 역광은 화소가 그대로");
check(result.backFront.every((count) => count === 0), "지향성 1 이면 해가 앞일 때 역광이 없음");
check(result.backFrontUndirected.inner === 0 && result.backFrontUndirected.outer > 500 && result.backFrontUndirected.brighter > 500, "지향성 0 이면 해가 앞이어도 가장자리에 역광");
check(result.backBehind.inner === 0 && result.backBehind.outer > 500 && result.backBehind.brighter > 500, "해가 뒤면 가장자리에 역광");
check(isNear(result.backBehindFlatCenter, backlightExpected), "시선 영향도 0 의 가운데 화소는 역광 색");
console.log("  뒷면: 끔과 견줌 isBackfaceDisabled true " + result.bowlDisabled.join(", ") + ", false " + result.bowlEnabled.join(", ") + ", 가운데 " + formatPixel(result.bowlPlainCenter) + " " + formatPixel(result.bowlDisabledCenter) + " " + formatPixel(result.bowlEnabledCenter));
check(isNear(result.bowlPlainCenter, [0, 0, 0]) && isNear(result.bowlDisabledCenter, [0, 0, 0]), "뒷면을 끄면 안쪽 가운데는 그대로 검정");
check(isNear(result.bowlEnabledCenter, backlightExpected), "뒷면을 켜면 안쪽 가운데는 역광 색");
check(result.bowlEnabled[1] > result.bowlDisabled[1] + 1000, "뒷면을 켜면 안쪽이 바뀜");

const [plainCenter, scaleCenter, rotationCenter, blurCenter, normalCenter, normalScaleZeroCenter, stripCenter, stripShiftCenter] = result.centerList;
const [plainRight, scaleRight, rotationRight, rolledRight, rolledStableRight] = result.rightList;
console.log("  매트캡 끔: 기본값만 준 꼴 " + result.matcapDefaults.join(", ") + ", 매트캡 없는 전용 노멀 맵 " + result.matcapNormalOnly.join(", "));
check(result.matcapDefaults.every((count) => count === 0), "기본값만 준 매트캡 꼴은 화소가 그대로");
check(result.matcapNormalOnly.every((count) => count === 0), "매트캡 텍스처 없는 전용 노멀 맵은 화소가 그대로");
console.log("  매트캡 가운데, 오른쪽: 그대로 " + formatPixel(plainCenter) + " " + formatPixel(plainRight) + ", UV 배 2 " + formatPixel(scaleCenter) + " " + formatPixel(scaleRight) + " (다른 화소 " + result.matcapScale.join(", ") + "), 돌림 π " + formatPixel(rotationCenter) + " " + formatPixel(rotationRight) + " (다른 화소 " + result.matcapRotation.join(", ") + ")");
check(isNear(plainCenter, readBandPixel(2, 2)) && isNear(plainRight, readBandPixel(4, 2)), "매트캡 띠: 가운데 (2, 2), 오른쪽 (4, 2)");
check(isNear(scaleCenter, readBandPixel(2, 2)) && isNear(scaleRight, readBandPixel(3, 2)) && result.matcapScale[1] > 500, "UV 배 2: 가운데 그대로, 오른쪽 (3, 2)");
check(isNear(rotationCenter, readBandPixel(2, 2)) && isNear(rotationRight, readBandPixel(0, 2)) && result.matcapRotation[1] > 500, "돌림 π: 가운데 그대로, 오른쪽 (0, 2)");
console.log("  흐림 3: 가운데 " + formatPixel(blurCenter) + " (셈 (150, 150, 150)), 흐림 0 과 다른 화소 " + result.matcapBlur.join(", "));
check(isNear(blurCenter, [150, 150, 150]) && result.matcapBlur[1] > 500, "흐림 3 은 바둑판의 마지막 밉(평균)");
console.log("  기울임 고정: 기울이지 않은 카메라 " + result.matcapStableUnrolled.join(", ") + ", 90 도 기울인 오른쪽 " + formatPixel(rolledRight) + " 고정 " + formatPixel(rolledStableRight) + " (다른 화소 " + result.matcapRolledStable.join(", ") + ")");
check(result.matcapStableUnrolled.every((count) => count === 0), "기울이지 않은 카메라에서 기울임 고정은 화소가 그대로");
check(isNear(rolledRight, readBandPixel(4, 2)) && isNear(rolledStableRight, readBandPixel(2, 4)) && result.matcapRolledStable[1] > 500, "기울임 고정은 매트캡을 월드에 붙임: 오른쪽 (4, 2) 가 (2, 4)");
console.log("  마스크 반전: 마스크 없음과 매트캡 없음 " + result.matcapInvertNoMask.join(", ") + ", 마스크 B 0 과 마스크 없는 매트캡 " + result.matcapInvertMaskZero.join(", "));
check(result.matcapInvertNoMask.every((count) => count === 0), "마스크 없이 반전하면 매트캡이 없음");
check(result.matcapInvertMaskZero.every((count) => count === 0), "마스크 B 0 을 반전하면 마스크 없는 매트캡");
console.log("  전용 노멀 맵: 가운데 " + formatPixel(normalCenter) + ", 표면 노멀 맵과 다른 화소 " + result.matcapSurfaceNormal.join(", ") + ", 배 0 " + formatPixel(normalScaleZeroCenter) + ", 띠 텍스처 " + formatPixel(stripCenter) + " UV 옮김 " + formatPixel(stripShiftCenter));
check(isNear(normalCenter, readBandPixel(3, 2)), "전용 노멀 맵 (0.4, 0, 0.917) 은 가운데를 (3, 2) 로");
check(result.matcapSurfaceNormal.every((count) => count === 0), "전용 노멀 맵의 매트캡은 같은 텍스처를 표면 노멀 맵으로 준 것과 같음");
check(isNear(normalScaleZeroCenter, readBandPixel(2, 2)), "배 0 은 노멀 맵 없음");
check(isNear(stripCenter, readBandPixel(3, 2)) && isNear(stripShiftCenter, readBandPixel(1, 2)), "UV 옮김 0.375 는 둘째 텍셀 (-0.4, 0, 0.917) 을 읽음");
console.log("  두 엔진 견줄 화소: 림 그늘 " + formatPixel(result.rimShadeAllCenter) + ", 역광 " + formatPixel(result.backBehindFlatCenter) + " " + formatPixel(result.bowlEnabledCenter) + ", 매트캡 " + [plainRight, scaleRight, rotationRight, blurCenter, rolledStableRight, normalCenter, stripShiftCenter].map(formatPixel).join(" "));
console.log("툰 림 그늘, 역광, 매트캡 꼴 크롬 시험 통과 (" + checkCount + " 검사)");
