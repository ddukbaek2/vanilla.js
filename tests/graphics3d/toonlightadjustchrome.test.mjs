//==============================================================================
// 툰 그늘 경계 옮김 텍스처, 밝기 천장, 빛 색 쓰기 몫의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonlightadjustchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 UV 가 있는 구를 화면 세 칸에 하나씩 그린다. 바탕빛(하늘, 땅)은 0 이라 몸 색은 해가 주는 확산 몫뿐이다.
// - 끈 값은 화소가 그대로다: shadeGradeStrength 0, 마스크 없는 shadeGradeStrength, maximumBrightness 0 은 주지 않은 그리기와 같다.
// - 그늘 경계 옮김: 마스크 A = 255 와 shadeGradeStrength s 는 shadeOffset s 와, A = 0 은 shadeOffset -s 와 화소가 같다. ((A x 2 - 1) x s)
// - 밝기 천장: 감마 색 공간에서 확산 몫이 바탕색 c 의 선형 값 x 천장 m 이면 화소는 c x m^(1 / 2.2) 다. 해를 다 받는 가운데 화소를 손으로 셈한 값과 견주고,
//   minimumBrightness 와 함께 주면 가장 어두운 구 화소가 c x 바닥^(1 / 2.2), 가장 밝은 것이 c x 천장^(1 / 2.2) 이다. 천장은 어떤 화소도 밝게 하지 않는다.
// - 빛 색 쓰기 몫: 1 은 true, 0 은 false 와 화소가 같다. 바탕 0.5 는 가운데 화소가 c x mix(세기, 해 색, 0.5)^(1 / 2.2), 바깥선 0.5 는 흰 선이 mix(1, 해 색, 0.5) 다.
//   (세기 = 0.299 R + 0.587 G + 0.114 B)
// - GL 오류가 없다.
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
		response.end("<!doctype html><title>toon light adjust</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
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
		const { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 480;
		const height = 200;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.62, 48, 24), Matrix4.createIdentity(), "#c8b8a0", { hasOutline: true });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		const createMask = (alpha) => {
			return renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, alpha]) }, { isMipmapped: false, isColorData: false });
		};
		const brightMask = createMask(255);
		const darkMask = createMask(0);
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, width / height, 0.1, 50);
		// 하이라이트, 림, 바깥선 없이 확산 몫만. (칸마다 꼴을 덮어 준다)
		const plainOptions = { specularScale: 0, rimScale: 0, hasOutline: false };
		const readFrame = (optionsList, lightColorUsage) => {
			renderer.setLightColorUsage(lightColorUsage !== undefined ? lightColorUsage : { base: true, shade: true, highlight: true, rim: true, shadeRim: true, matcap: true, angelRing: true, outline: true });
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			optionsList.forEach((options, index) => {
				renderer.drawMesh(sphereMesh, Matrix4.createTranslation(-1.6 + 1.6 * index, 0, 0), Object.assign({}, plainOptions, options));
			});
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return pixels;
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
		const readPixel = (pixels, pixelX, pixelY) => {
			const index = (pixelY * width + pixelX) * 4;
			return [pixels[index], pixels[index + 1], pixels[index + 2]];
		};
		// 가운데 칸 구 화소의 범위와 밝아진 화소 수. (바탕과 같은 화소는 뺀다)
		const readSphereRange = (plain, adjusted) => {
			const background = [plain[0], plain[1], plain[2]];
			const minimum = [255, 255, 255];
			const maximum = [0, 0, 0];
			let sphereCount = 0;
			let brightenedCount = 0;
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 180; pixelX < 300; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (plain[index] === background[0] && plain[index + 1] === background[1] && plain[index + 2] === background[2]) {
						continue;
					}
					sphereCount++;
					for (let channel = 0; channel < 3; channel++) {
						minimum[channel] = Math.min(minimum[channel], adjusted[index + channel]);
						maximum[channel] = Math.max(maximum[channel], adjusted[index + channel]);
					}
					if (adjusted[index] > plain[index] || adjusted[index + 1] > plain[index + 1] || adjusted[index + 2] > plain[index + 2]) {
						brightenedCount++;
					}
				}
			}
			return { sphereCount: sphereCount, minimum: minimum, maximum: maximum, brightenedCount: brightenedCount };
		};
		// 가운데 줄에서 가운데 칸 구의 오른쪽 바깥선 화소. (오른쪽 끝에서 들어오며 바탕과 다른 첫 화소)
		const readOutlinePixel = (pixels) => {
			const background = readPixel(pixels, 299, 100);
			for (let pixelX = 299; pixelX > 240; pixelX--) {
				const pixel = readPixel(pixels, pixelX, 100);
				if (pixel[0] !== background[0] || pixel[1] !== background[1] || pixel[2] !== background[2]) {
					return pixel;
				}
			}
			return background;
		};
		const frames = {};
		// 해는 오른쪽 옆에서. (가운데 화소가 그늘 경계, 바탕빛 없음)
		renderer.setLight([-1, 0, 0], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		frames.sidePlain = readFrame([{}, {}, {}]);
		frames.gradeOff = readFrame([{ maskTexture: brightMask }, { maskTexture: brightMask, shadeGradeStrength: 0 }, { shadeGradeStrength: 0.3 }]);
		frames.gradeMaskOnly = readFrame([{ maskTexture: brightMask }, { maskTexture: brightMask }, {}]);
		frames.gradeBright = readFrame([{ maskTexture: brightMask, shadeGradeStrength: 0.3 }, { maskTexture: darkMask, shadeGradeStrength: 0.3 }, {}]);
		frames.gradeReference = readFrame([{ maskTexture: brightMask, shadeOffset: 0.3 }, { maskTexture: darkMask, shadeOffset: -0.3 }, {}]);
		frames.maximumOff = readFrame([{}, { maximumBrightness: 0 }, {}]);
		frames.maximumCapped = readFrame([{}, { maximumBrightness: 0.5 }, {}]);
		frames.clampBoth = readFrame([{}, { minimumBrightness: 0.8, maximumBrightness: 0.9 }, {}]);
		// 해는 카메라 쪽에서. (가운데 화소가 해를 다 받는다)
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		frames.frontPlain = readFrame([{}, {}, {}]);
		frames.frontCapped = readFrame([{}, { maximumBrightness: 0.5 }, {}]);
		renderer.setLight([0, 0, -1], [1, 0.5, 0.25], [0, 0, 0], [0, 0, 0]);
		const outlineOptions = { hasOutline: true, outlineColor: [1, 1, 1, 1] };
		frames.usageTrue = readFrame([{}, outlineOptions, {}], { base: true, outline: true });
		frames.usageOne = readFrame([{}, outlineOptions, {}], { base: 1, outline: 1 });
		frames.usageFalse = readFrame([{}, outlineOptions, {}], { base: false, outline: false });
		frames.usageZero = readFrame([{}, outlineOptions, {}], { base: 0, outline: 0 });
		frames.usageHalf = readFrame([{}, outlineOptions, {}], { base: 0.5, outline: 0.5 });
		renderer.setLightColorUsageAmount({ base: 0.25 });
		renderer.setLightColorUsage({ outline: false });
		const amount = renderer.getLightSet().getLightColorUsageAmount();
		const usage = renderer.getLightSet().getLightColorUsage();
		const error = webGL2RenderingContext.getError();
		return {
			error: error,
			gradeOff: countDifferences(frames.gradeMaskOnly, frames.gradeOff),
			gradeOffPlain: countDifferences(frames.sidePlain, frames.gradeOff)[2],
			gradeVisible: countDifferences(frames.gradeMaskOnly, frames.gradeBright),
			gradeReference: countDifferences(frames.gradeReference, frames.gradeBright),
			maximumOff: countDifferences(frames.sidePlain, frames.maximumOff),
			maximumCapped: countDifferences(frames.sidePlain, frames.maximumCapped),
			maximumRange: readSphereRange(frames.sidePlain, frames.maximumCapped),
			clampRange: readSphereRange(frames.sidePlain, frames.clampBoth),
			frontPlainCenter: readPixel(frames.frontPlain, 240, 100),
			frontCappedCenter: readPixel(frames.frontCapped, 240, 100),
			usageOne: countDifferences(frames.usageTrue, frames.usageOne),
			usageZero: countDifferences(frames.usageFalse, frames.usageZero),
			usageHalf: countDifferences(frames.usageTrue, frames.usageHalf),
			usageTrueCenter: readPixel(frames.usageTrue, 240, 100),
			usageFalseCenter: readPixel(frames.usageFalse, 240, 100),
			usageHalfCenter: readPixel(frames.usageHalf, 240, 100),
			outlineTrue: readOutlinePixel(frames.usageTrue),
			outlineFalse: readOutlinePixel(frames.usageFalse),
			outlineHalf: readOutlinePixel(frames.usageHalf),
			amount: amount,
			usage: usage,
		};
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

// 손으로 셈한 값. (감마 색 공간: 바탕색은 c^2.2 로 펴서 셈하고 화면에는 ^(1 / 2.2) 로 접는다)
const baseColor = [200, 184, 160];
const readGammaPixel = (linearScale) => {
	return baseColor.map((value, channel) => value * Math.pow(linearScale[channel], 1 / 2.2));
};
const isNear = (pixel, expected) => {
	return pixel.every((value, channel) => Math.abs(value - expected[channel]) <= 1);
};
const formatPixel = (pixel) => {
	return "(" + pixel.map((value) => (Number.isInteger(value) ? value : value.toFixed(1))).join(", ") + ")";
};
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");

console.log("  그늘 경계 옮김 끔 (세기 0, 마스크 없는 세기): 칸마다 다른 화소 " + result.gradeOff.join(", ") + ", 마스크 없는 칸 대 꼴 없음 " + result.gradeOffPlain);
check(result.gradeOff[0] === 0 && result.gradeOff[1] === 0, "shadeGradeStrength 0 은 마스크만 준 그리기와 화소가 같음");
check(result.gradeOffPlain === 0, "마스크 없는 shadeGradeStrength 는 꼴 없는 그리기와 화소가 같음");
console.log("  그늘 경계 옮김 0.3: 마스크만과 다른 화소 " + result.gradeVisible.join(", ") + ", shadeOffset 견줌 다른 화소 " + result.gradeReference.join(", "));
check(result.gradeVisible[0] > 200 && result.gradeVisible[1] > 200, "그늘 경계 옮김이 그늘 경계를 옮김 (" + result.gradeVisible.join(", ") + ")");
check(result.gradeReference[0] === 0, "마스크 A = 255, 세기 0.3 은 shadeOffset 0.3 과 화소가 같음 ((1 x 2 - 1) x 0.3)");
check(result.gradeReference[1] === 0, "마스크 A = 0, 세기 0.3 은 shadeOffset -0.3 과 화소가 같음 ((0 x 2 - 1) x 0.3)");

console.log("  밝기 천장 0: 칸마다 다른 화소 " + result.maximumOff.join(", "));
check(result.maximumOff.every((count) => count === 0), "maximumBrightness 0 은 주지 않은 그리기와 화소가 같음");
const capped = readGammaPixel([0.5, 0.5, 0.5]);
const floor = readGammaPixel([0.8, 0.8, 0.8]);
const ceiling = readGammaPixel([0.9, 0.9, 0.9]);
const plainLit = readGammaPixel([1, 1, 1]);
console.log("  밝기 천장 0.5: 다른 화소 " + result.maximumCapped.join(", ") + ", 밝아진 화소 " + result.maximumRange.brightenedCount + ", 해를 다 받는 가운데 화소 " + formatPixel(result.frontPlainCenter) + " → " + formatPixel(result.frontCappedCenter) + " (셈 " + formatPixel(plainLit) + " → " + formatPixel(capped) + ")");
check(result.maximumCapped[0] === 0 && result.maximumCapped[2] === 0, "천장을 주지 않은 칸은 화소가 같음");
check(result.maximumCapped[1] > 300, "천장이 밝은 면을 누름 (" + result.maximumCapped[1] + ")");
check(result.maximumRange.brightenedCount === 0, "천장은 어떤 화소도 밝게 하지 않음 (" + result.maximumRange.brightenedCount + ")");
check(isNear(result.frontPlainCenter, plainLit), "천장 없이 해를 다 받는 화소는 바탕색 그대로 (" + formatPixel(result.frontPlainCenter) + ")");
check(isNear(result.frontCappedCenter, capped), "해를 다 받는 화소는 c x 0.5^(1 / 2.2) " + formatPixel(capped) + " (" + formatPixel(result.frontCappedCenter) + ")");
check(result.maximumRange.maximum.every((value, channel) => value <= Math.round(capped[channel]) + 1), "모든 구 화소가 천장 아래 (가장 밝은 " + formatPixel(result.maximumRange.maximum) + ")");
console.log("  바닥 0.8 과 천장 0.9 (그늘 쪽 빛은 기본 램프의 그늘 단): 구 화소 " + result.clampRange.sphereCount + " 의 범위 " + formatPixel(result.clampRange.minimum) + " ~ " + formatPixel(result.clampRange.maximum) + " (셈 " + formatPixel(floor) + " ~ " + formatPixel(ceiling) + ")");
check(result.clampRange.sphereCount > 2000, "구가 그려짐 (" + result.clampRange.sphereCount + ")");
check(isNear(result.clampRange.minimum, floor), "가장 어두운 구 화소는 c x 0.8^(1 / 2.2) (" + formatPixel(result.clampRange.minimum) + ")");
check(isNear(result.clampRange.maximum, ceiling), "가장 밝은 구 화소는 c x 0.9^(1 / 2.2) (" + formatPixel(result.clampRange.maximum) + ")");

const sunColor = [1, 0.5, 0.25];
const intensity = 0.299 * sunColor[0] + 0.587 * sunColor[1] + 0.114 * sunColor[2];
const halfLight = sunColor.map((value) => intensity + (value - intensity) * 0.5);
const expectedTrue = readGammaPixel(sunColor);
const expectedFalse = readGammaPixel([intensity, intensity, intensity]);
const expectedHalf = readGammaPixel(halfLight);
console.log("  빛 색 쓰기 1 대 true, 0 대 false: 다른 화소 " + result.usageOne.join(", ") + " / " + result.usageZero.join(", ") + ", 0.5 대 true " + result.usageHalf.join(", "));
check(result.usageOne.every((count) => count === 0), "빛 색 쓰기 1 은 true 와 화소가 같음");
check(result.usageZero.every((count) => count === 0), "빛 색 쓰기 0 은 false 와 화소가 같음");
check(result.usageHalf.every((count) => count > 300), "빛 색 쓰기 0.5 는 true 와 다름 (" + result.usageHalf.join(", ") + ")");
console.log("  가운데 화소 true " + formatPixel(result.usageTrueCenter) + " (셈 " + formatPixel(expectedTrue) + "), false " + formatPixel(result.usageFalseCenter) + " (셈 " + formatPixel(expectedFalse) + "), 0.5 " + formatPixel(result.usageHalfCenter) + " (셈 " + formatPixel(expectedHalf) + ")");
check(isNear(result.usageTrueCenter, expectedTrue), "빛 색 쓰기 true 의 가운데 화소는 c x 해 색^(1 / 2.2)");
check(isNear(result.usageFalseCenter, expectedFalse), "빛 색 쓰기 false 의 가운데 화소는 c x 세기^(1 / 2.2)");
check(isNear(result.usageHalfCenter, expectedHalf), "빛 색 쓰기 0.5 의 가운데 화소는 c x mix(세기, 해 색, 0.5)^(1 / 2.2)");
const outlineTrue = sunColor.map((value) => value * 255);
const outlineHalf = sunColor.map((value) => (0.5 + value * 0.5) * 255);
console.log("  흰 바깥선 true " + formatPixel(result.outlineTrue) + " (셈 " + formatPixel(outlineTrue) + "), false " + formatPixel(result.outlineFalse) + ", 0.5 " + formatPixel(result.outlineHalf) + " (셈 " + formatPixel(outlineHalf) + ")");
check(isNear(result.outlineTrue, outlineTrue), "바깥선 빛 색 쓰기 true 는 해 색");
check(isNear(result.outlineFalse, [255, 255, 255]), "바깥선 빛 색 쓰기 false 는 흰색");
check(isNear(result.outlineHalf, outlineHalf), "바깥선 빛 색 쓰기 0.5 는 mix(1, 해 색, 0.5)");
console.log("  몫 반환: " + JSON.stringify(result.amount) + ", 준 꼴: " + JSON.stringify(result.usage));
check(result.amount.base === 0.25 && result.amount.outline === 0 && result.amount.shade === 1, "getLightColorUsageAmount 는 수 (base 0.25, 앞서 false 인 outline 0, true 인 shade 1)");
check(result.usage.base === 0.25 && result.usage.outline === false, "getLightColorUsage 는 준 꼴 그대로 (수는 수, 참 거짓은 참 거짓)");
console.log("툰 그늘 경계 옮김, 밝기 천장, 빛 색 쓰기 몫 크롬 시험 통과 (" + checkCount + " 검사)");
