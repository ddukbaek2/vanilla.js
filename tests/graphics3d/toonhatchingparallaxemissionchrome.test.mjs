//==============================================================================
// 툰 해칭, 시차, 빛남 애니메이션의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonhatchingparallaxemissionchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 직교 카메라로 화면 세 칸에 하나씩 그리고 칸 가운데 화소(80, 240, 400 열, 100 행)를 본다.
//   직교 카메라라 칸 가운데 화소의 시선은 (0, 0, 1) 이고 구의 노멀도 (0, 0, 1) 이다. 바탕빛(하늘, 땅), 채움 빛, 하이라이트, 림은 0 이다.
// - 해칭: 그늘 램프를 지운(칸 없음, 반 램버트) 흰 구에 해를 뒤에서 비추면 가운데의 해를 받는 몫은 shadeOffset 이고 화소는 255 x 몫^(1 / 2.2) 다.
//   무늬 텍셀 (0.8, 0.6, 0.4, 0.2) 로 분포 곡선 다섯 점 사이의 몫 p 를 손셈해 화소 255 x mix(몫, p, 세기)^(1 / 2.2) 와 견준다. (기본 자리, 세기 0.5, 다른 자리)
//   해를 옆에서 비추고 shadeOffset 0.5 면 해 쪽 반은 몫이 1 이상이라 무늬가 없고(화소 그대로), 그늘 쪽 반만 바뀐다. 줄무늬 텍스처의 UV 배 3 은 배 1 과 그늘 쪽이 다르다.
// - 시차: 빛 받지 않는 흰 두께 0 상자의 앞면(u 는 +x, v 는 -y)에 5 x 5 띠 텍스처(텍셀 (u 띠, v 띠) 의 색이 (u 띠 x 60, v 띠 x 60, 128))를 바탕색으로 준다.
//   상자를 y 축으로 π/6 돌리면 접선 공간 시선의 x 는 돌린 +x 축의 z 이고, 배 0.8 기준 높이 0.5 높이 1 의 UV 옮김은 그 x 0.5 x 0.8 이라 가운데 u 0.5 의 띠가 옮겨진다.
//   그 그림은 시차 없이 uvTransform 으로 같은 만큼 옮긴 그림과 같다. 컨트롤 텍스처 B 0 은 높이 0 이라 반대쪽으로, B 1 은 높이 고정과 같고, 기준 높이 0 은 두 배로 옮긴다.
//   돌리지 않은 상자(시선이 노멀과 같음)는 시차를 켜도 화소가 그대로다.
// - 빛남 애니메이션: 빛 받지 않는 검은 두께 0 상자에 흰 빛남 색과 띠 텍스처를 빛남으로 준다. 화소는 텍셀이다. (감마 색 공간)
//   frameTime 1 의 흐름 [0.2, 0] 은 가운데를 (3, 2) 띠로, [0, 0.2] 는 (2, 3) 으로, 초당 돌림 π/2 는 가운데를 그대로 두고 가운데 오른쪽 u 0.7 자리를 (2, 3) 으로 옮긴다.
//   왕복은 frameTime 1.5 와 2.5 에서 τ 가 0.5 라 흐름 [0.4, 0] 이 (3, 2) 이고, 왕복이 아니면 1.5 에서 u 가 1.1 로 감겨 (0, 2), 2.5 에서 1.5 로 감겨 (2, 2) 다.
//   시간 색 (0.5, 1, 0.25) 와 속도 π/2 는 frameTime 1 에서 sin 이 1 이라 화소가 텍셀 x 색, 속도 3π/2 는 sin 이 -1 이라 그대로, 속도 π/6 은 몫 0.75 로 섞는다.
//   시점 색은 π/3 돌린 상자(N.V 0.5)에서 몫 x 0.5 로 섞는다. (흰 빛남, 텍스처 없음, 화소 255 x mix(1, 색^2.2, 몫 x 0.5)^(1 / 2.2))
// - 끈 값은 화소가 그대로다: 세기 0 이나 텍스처 없는 해칭 꼴, 배 0 의 시차 꼴, 흐름, 돌림, 시간 색 속도, 시점 색 몫이 모두 0 인 빛남 꼴은 주지 않은 그리기와 같다.
// - GL 오류가 없다. 탐침 화소는 러스트 판 tests/toonhatchingparallaxemission.rs 와 같은 값이다.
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
		response.end("<!doctype html><title>toon hatching parallax emission</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, MeshBuilder, createSphereGeometry, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 480;
		const height = 200;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const createMesh = (geometry, color, partOptions) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), color, Object.assign({ hasOutline: false }, partOptions));
			return renderer.createMesh(builder.readArrays());
		};
		const sphereMesh = createMesh(createSphereGeometry(0.62, 48, 24), "#ffffff", {});
		// 두께 0 의 상자. (옆면은 넓이가 없어 그려지지 않고 뒷면은 가려져 앞면만 보인다)
		const boxGeometry = createBoxGeometry(1.2, 1.2, 0);
		const whiteBoxMesh = createMesh(boxGeometry, "#ffffff", { isUnlit: true });
		const blackBoxMesh = createMesh(boxGeometry, "#000000", { isUnlit: true });
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		// 직교 투영. (한 화소가 0.01, 칸 가운데 x -1.6, 0, 1.6 은 화소 80, 240, 400)
		const projectionMatrix = Matrix4.createOrthographic(-2.4, 2.4, -1, 1, 0.1, 50);
		const createTexture = (textureWidth, rowList, options) => {
			const data = new Uint8Array(rowList.flat(2));
			return renderer.createTexture({ width: textureWidth, height: rowList.length, data: data }, options);
		};
		const nearestData = { isMipmapped: false, isRepeated: true, isFiltered: false, isColorData: false };
		const nearestColor = { isMipmapped: false, isRepeated: true, isFiltered: false, isColorData: true };
		const bandTexture = createTexture(5, [0, 1, 2, 3, 4].map((vBand) => [0, 1, 2, 3, 4].map((uBand) => [uBand * 60, vBand * 60, 128, 255])), nearestColor);
		const hatchingTexture = createTexture(1, [[[204, 153, 102, 51]]], nearestData);
		const stripeTexture = createTexture(4, [[[0, 0, 0, 0], [255, 255, 255, 255], [0, 0, 0, 0], [255, 255, 255, 255]]], nearestData);
		const controlLowTexture = createTexture(1, [[[0, 0, 0, 255]]], nearestData);
		const controlHighTexture = createTexture(1, [[[0, 0, 255, 255]]], nearestData);
		const readFrame = (mesh, optionsList, angleList = [0, 0, 0]) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			optionsList.forEach((options, index) => {
				const modelMatrix = Matrix4.createTranslation(-1.6 + 1.6 * index, 0, 0);
				modelMatrix.multiply(Matrix4.createRotationY(angleList[index]));
				renderer.drawMesh(mesh, modelMatrix, Object.assign({ hasOutline: false }, options));
			});
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 칸마다 다른 화소 수. (칸 0, 1, 2 는 x 0 ~ 159, 160 ~ 319, 320 ~ 479)
		const countDifferences = (first, second) => {
			const differentCounts = [0, 0, 0];
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
						differentCounts[Math.min(2, Math.floor(pixelX / 160))]++;
					}
				}
			}
			return differentCounts;
		};
		// 가운데 칸의 다른 화소를 가운데 열(240)의 왼쪽과 오른쪽(240 부터)으로 나눠 센다.
		const countHalves = (first, second) => {
			const counts = { left: 0, right: 0 };
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 160; pixelX < 320; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
						if (pixelX < 240) {
							counts.left++;
						}
						else {
							counts.right++;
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
		const readCenters = (pixels) => [80, 240, 400].map((pixelX) => readPixel(pixels, pixelX, 100));
		const frames = {};
		renderer.setSpecular(0, 16, 0);
		renderer.setRimLight([0, 0, 0], 0);
		// 해칭. (그늘 램프를 지워 해의 확산이 램프 좌표 그대로, 해는 뒤에서)
		renderer.setShadeRamp([], [], [], true);
		renderer.setLight([0, 0, 1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const withHatching = (options) => Object.assign({ hatchingTexture: hatchingTexture }, options);
		frames.hatchPlain = readFrame(sphereMesh, [{ shadeOffset: 0.875 }, { shadeOffset: 0.625 }, { shadeOffset: 0.375 }]);
		frames.hatchOff = readFrame(sphereMesh, [{ shadeOffset: 0.875, hatchingTexture: hatchingTexture, hatchingStrength: 0 }, { shadeOffset: 0.625, hatchingScale: 3, hatchingLevels: [0.9, 0.6, 0.3, 0.1] }, { shadeOffset: 0.375, hatchingTexture: null, hatchingStrength: 1 }]);
		frames.hatchFirst = readFrame(sphereMesh, [withHatching({ shadeOffset: 0.875 }), withHatching({ shadeOffset: 0.625 }), withHatching({ shadeOffset: 0.375 })]);
		frames.hatchSecond = readFrame(sphereMesh, [withHatching({ shadeOffset: 0.125 }), withHatching({ shadeOffset: -0.5 }), withHatching({ shadeOffset: 1.2 })]);
		frames.hatchThird = readFrame(sphereMesh, [withHatching({ shadeOffset: 0.375, hatchingStrength: 0.5 }), withHatching({ shadeOffset: 0.45, hatchingLevels: [0.9, 0.6, 0.3, 0.1] }), withHatching({ shadeOffset: 0.95, hatchingLevels: [0.9, 0.6, 0.3, 0.1] })]);
		// 해칭은 그늘 쪽에만. (해가 오른쪽 옆, shadeOffset 0.5 면 오른쪽 반은 받는 몫이 1 이상)
		renderer.setLight([-1, 0, 0], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const sideOptions = { shadeOffset: 0.5 };
		frames.sidePlain = readFrame(sphereMesh, [sideOptions, sideOptions, sideOptions]);
		frames.sideStripe = readFrame(sphereMesh, [0, 1, 2].map(() => Object.assign({ hatchingTexture: stripeTexture }, sideOptions)));
		frames.sideStripeScaled = readFrame(sphereMesh, [0, 1, 2].map(() => Object.assign({ hatchingTexture: stripeTexture, hatchingScale: 3 }, sideOptions)));
		// 시차. (빛 받지 않는 흰 상자, π/6 돌림)
		const tilt = Math.PI / 6;
		const tiltList = [tilt, tilt, tilt];
		const baseOptions = { baseColorTexture: bandTexture };
		const withBase = (options) => Object.assign({}, baseOptions, options);
		const tiltedXAxis = Matrix4.createRotationY(tilt).getElements();
		const parallaxShift = tiltedXAxis[2] * 0.5 * 0.8;
		frames.parallaxPlain = readFrame(whiteBoxMesh, [baseOptions, baseOptions, baseOptions], tiltList);
		frames.parallaxOff = readFrame(whiteBoxMesh, [withBase({ parallaxScale: 0, parallaxOffset: 0.2 }), withBase({ parallaxScale: 0, isParallaxHeightFromControl: true, controlTexture: controlLowTexture }), withBase({ parallaxScale: Number.NaN })], tiltList);
		frames.parallaxFixed = readFrame(whiteBoxMesh, [withBase({ parallaxScale: 0.8 }), withBase({ parallaxScale: 0.8, parallaxOffset: 0.5 }), withBase({ parallaxScale: 0.8, isParallaxHeightFromControl: true })], tiltList);
		frames.parallaxReference = readFrame(whiteBoxMesh, [0, 1, 2].map(() => withBase({ uvTransform: [parallaxShift, 0, 1, 1] })), tiltList);
		frames.parallaxControl = readFrame(whiteBoxMesh, [withBase({ parallaxScale: 0.8, isParallaxHeightFromControl: true, controlTexture: controlLowTexture }), withBase({ parallaxScale: 0.8, isParallaxHeightFromControl: true, controlTexture: controlHighTexture }), withBase({ parallaxScale: 0.8, parallaxOffset: 0 })], tiltList);
		frames.parallaxFlatPlain = readFrame(whiteBoxMesh, [baseOptions, baseOptions, baseOptions]);
		frames.parallaxFlat = readFrame(whiteBoxMesh, [0, 1, 2].map(() => withBase({ parallaxScale: 0.8 })));
		// 빛남 애니메이션. (빛 받지 않는 검은 상자, 흰 빛남 x 띠 텍스처)
		const emissionOptions = { emissiveColor: [1, 1, 1], emissiveTexture: bandTexture };
		const withEmission = (options) => Object.assign({}, emissionOptions, options);
		renderer.setFrameTime(1);
		frames.emissionPlain = readFrame(blackBoxMesh, [emissionOptions, emissionOptions, emissionOptions]);
		frames.emissionOff = readFrame(blackBoxMesh, [withEmission({ emissionScroll: [0, 0], emissionRotationSpeed: 0, isEmissionPingPong: true }), withEmission({ emissionColorShift: [0.5, 1, 0.25], emissionColorShiftSpeed: 0 }), withEmission({ emissionViewShift: [0.2, 0.4, 1], emissionViewShiftAmount: 0, emissionScroll: [Number.NaN, 1] })]);
		frames.emissionScroll = readFrame(blackBoxMesh, [withEmission({ emissionScroll: [0.2, 0] }), withEmission({ emissionScroll: [0, 0.2] }), withEmission({ emissionRotationSpeed: Math.PI / 2 })]);
		frames.emissionColor = readFrame(blackBoxMesh, [withEmission({ emissionColorShift: [0.5, 1, 0.25], emissionColorShiftSpeed: Math.PI / 2 }), withEmission({ emissionColorShift: [0.5, 1, 0.25], emissionColorShiftSpeed: Math.PI * 1.5 }), withEmission({ emissionColorShift: [0.5, 1, 0.25], emissionColorShiftSpeed: Math.PI / 6 })]);
		const pingPongOptions = [withEmission({ emissionScroll: [0.4, 0], isEmissionPingPong: true }), withEmission({ emissionScroll: [0.4, 0] }), withEmission({ emissionScroll: [0.4, 0], isEmissionPingPong: true })];
		renderer.setFrameTime(1.5);
		frames.emissionEarly = readFrame(blackBoxMesh, pingPongOptions);
		renderer.setFrameTime(2.5);
		frames.emissionLate = readFrame(blackBoxMesh, pingPongOptions);
		renderer.setFrameTime(0);
		const viewTilt = Math.PI / 3;
		const viewOptions = { emissiveColor: [1, 1, 1] };
		frames.viewPlain = readFrame(blackBoxMesh, [viewOptions, viewOptions, viewOptions], [viewTilt, viewTilt, viewTilt]);
		frames.viewShift = readFrame(blackBoxMesh, [Object.assign({ emissionViewShift: [0.2, 0.4, 1], emissionViewShiftAmount: 1 }, viewOptions), Object.assign({ emissionViewShift: [0.2, 0.4, 1], emissionViewShiftAmount: 0.5 }, viewOptions), Object.assign({ emissionViewShift: [0.2, 0.4, 1], emissionViewShiftAmount: 0 }, viewOptions)], [viewTilt, viewTilt, viewTilt]);
		const error = webGL2RenderingContext.getError();
		return {
			error: error,
			parallaxShift: parallaxShift,
			hatchOff: countDifferences(frames.hatchPlain, frames.hatchOff),
			hatchPlainCenters: readCenters(frames.hatchPlain),
			hatchFirstCenters: readCenters(frames.hatchFirst),
			hatchSecondCenters: readCenters(frames.hatchSecond),
			hatchThirdCenters: readCenters(frames.hatchThird),
			sideStripe: countHalves(frames.sidePlain, frames.sideStripe),
			sideStripeScaled: countHalves(frames.sideStripe, frames.sideStripeScaled),
			parallaxOff: countDifferences(frames.parallaxPlain, frames.parallaxOff),
			parallaxFixedReference: countDifferences(frames.parallaxFixed, frames.parallaxReference),
			parallaxFixedPlain: countDifferences(frames.parallaxFixed, frames.parallaxPlain),
			parallaxFlat: countDifferences(frames.parallaxFlatPlain, frames.parallaxFlat),
			parallaxPlainCenters: readCenters(frames.parallaxPlain),
			parallaxFixedCenters: readCenters(frames.parallaxFixed),
			parallaxControlCenters: readCenters(frames.parallaxControl),
			emissionOff: countDifferences(frames.emissionPlain, frames.emissionOff),
			emissionPlainCenters: readCenters(frames.emissionPlain),
			emissionScrollCenters: readCenters(frames.emissionScroll),
			emissionRotationRight: readPixel(frames.emissionScroll, 424, 100),
			emissionPlainRight: readPixel(frames.emissionPlain, 424, 100),
			emissionColorCenters: readCenters(frames.emissionColor),
			emissionEarlyCenters: readCenters(frames.emissionEarly),
			emissionLateCenters: readCenters(frames.emissionLate),
			viewPlainCenters: readCenters(frames.viewPlain),
			viewShiftCenters: readCenters(frames.viewShift),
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
const formatPixels = (pixelList) => {
	return pixelList.map(formatPixel).join(" ");
};
// 선형 몫 s 의 흰 감마 화소. (255 x clamp(s)^(1 / 2.2))
const readShadePixel = (value) => {
	const level = 255 * System.Math.pow(System.Math.max(0, System.Math.min(1, value)), 1 / 2.2);
	return [level, level, level];
};
// 해칭 분포 곡선. (무늬 텍셀 [r, g, b, a], 자리 [r, g, b, a])
const readHatchingPattern = (coordinate, texel, levels) => {
	const mix = (first, second, amount) => first + (second - first) * System.Math.max(0, System.Math.min(1, amount));
	if (coordinate >= 1) {
		return 1;
	}
	if (coordinate >= levels[0]) {
		return mix(texel[0], 1, (coordinate - levels[0]) / (1 - levels[0]));
	}
	if (coordinate >= levels[1]) {
		return mix(texel[1], texel[0], (coordinate - levels[1]) / (levels[0] - levels[1]));
	}
	if (coordinate >= levels[2]) {
		return mix(texel[2], texel[1], (coordinate - levels[2]) / (levels[1] - levels[2]));
	}
	if (coordinate >= levels[3]) {
		return mix(texel[3], texel[2], (coordinate - levels[3]) / (levels[2] - levels[3]));
	}
	return texel[3];
};
const hatchingTexel = [204 / 255, 153 / 255, 102 / 255, 51 / 255];
const defaultLevels = [0.75, 0.5, 0.25, 0];
const otherLevels = [0.9, 0.6, 0.3, 0.1];
const readHatchedPixel = (offset, strength, levels) => {
	const pattern = readHatchingPattern(offset, hatchingTexel, levels);
	return readShadePixel(offset + (pattern - offset) * strength);
};
// 띠 텍스처 텍셀 (u 띠, v 띠) 의 화소.
const readBandPixel = (uBand, vBand) => {
	return [uBand * 60, vBand * 60, 128];
};
// u 자리의 띠. (감아서)
const readBand = (value) => {
	const wrapped = value - System.Math.floor(value);
	return System.Math.min(4, System.Math.floor(wrapped * 5));
};

check(result.error === 0, "GL 오류 없음 (" + result.error + ")");

// 해칭.
console.log("  해칭 끔: 세기 0, 텍스처 없이 준 꼴, null 텍스처 " + result.hatchOff.join(", "));
check(result.hatchOff.every((count) => count === 0), "세기 0 이나 텍스처 없는 해칭 꼴은 화소가 그대로");
const hatchPlainExpected = [0.875, 0.625, 0.375].map(readShadePixel);
console.log("  해칭 없는 몫 0.875, 0.625, 0.375 가운데 " + formatPixels(result.hatchPlainCenters) + " (셈 " + formatPixels(hatchPlainExpected) + ")");
check(result.hatchPlainCenters.every((pixel, index) => isNear(pixel, hatchPlainExpected[index])), "그늘 램프를 지운 구 가운데 화소는 255 x 몫^(1 / 2.2)");
const hatchExpectedList = [
	[readHatchedPixel(0.875, 1, defaultLevels), readHatchedPixel(0.625, 1, defaultLevels), readHatchedPixel(0.375, 1, defaultLevels)],
	[readHatchedPixel(0.125, 1, defaultLevels), readHatchedPixel(-0.5, 1, defaultLevels), readHatchedPixel(1.2, 1, defaultLevels)],
	[readHatchedPixel(0.375, 0.5, defaultLevels), readHatchedPixel(0.45, 1, otherLevels), readHatchedPixel(0.95, 1, otherLevels)],
];
[result.hatchFirstCenters, result.hatchSecondCenters, result.hatchThirdCenters].forEach((centers, frameIndex) => {
	console.log("  해칭 " + (frameIndex + 1) + " 가운데 " + formatPixels(centers) + " (셈 " + formatPixels(hatchExpectedList[frameIndex]) + ")");
	check(centers.every((pixel, index) => isNear(pixel, hatchExpectedList[frameIndex][index])), "해칭 화소는 분포 곡선 p 를 세기로 섞은 몫의 화소 (" + (frameIndex + 1) + ")");
});
console.log("  해칭 그늘 쪽: 줄무늬와 끔 왼쪽 " + result.sideStripe.left + " 오른쪽 " + result.sideStripe.right + ", UV 배 3 과 배 1 왼쪽 " + result.sideStripeScaled.left + " 오른쪽 " + result.sideStripeScaled.right);
check(result.sideStripe.right === 0 && result.sideStripe.left > 500, "해칭은 해를 받는 몫이 1 이상인 쪽에 무늬가 없고 그늘 쪽만 바꿈");
check(result.sideStripeScaled.right === 0 && result.sideStripeScaled.left > 200, "해칭 UV 배는 그늘 쪽 무늬를 바꿈");

// 시차.
const parallaxBandList = [readBand(0.5 + result.parallaxShift), readBand(0.5 - result.parallaxShift), readBand(0.5 + result.parallaxShift * 2)];
const parallaxFixedExpected = readBandPixel(parallaxBandList[0], 2);
console.log("  시차 끔: " + result.parallaxOff.join(", ") + ", 돌리지 않은 상자 " + result.parallaxFlat.join(", ") + ", UV 옮김 " + result.parallaxShift.toFixed(4));
check(result.parallaxOff.every((count) => count === 0), "배 0 의 시차 꼴은 화소가 그대로");
check(result.parallaxFlat.every((count) => count === 0), "시선이 노멀과 같으면 시차를 켜도 화소가 그대로");
console.log("  시차 가운데: 끔 " + formatPixels(result.parallaxPlainCenters) + ", 높이 고정 " + formatPixels(result.parallaxFixedCenters) + " (셈 " + formatPixel(parallaxFixedExpected) + "), uvTransform 과 다른 화소 " + result.parallaxFixedReference.join(", ") + ", 끔과 다른 화소 " + result.parallaxFixedPlain.join(", "));
check(result.parallaxPlainCenters.every((pixel) => isNear(pixel, readBandPixel(2, 2))), "시차 없는 가운데는 (2, 2) 띠");
check(result.parallaxFixedCenters.every((pixel) => isNear(pixel, parallaxFixedExpected)), "높이 고정 시차는 가운데 u 를 시선 x x 0.5 x 0.8 만큼 옮김");
check(result.parallaxFixedReference.every((count) => count <= 4) && result.parallaxFixedPlain.every((count) => count > 1000), "높이 고정 시차는 uvTransform 으로 같은 만큼 옮긴 그림과 같음");
const parallaxControlExpected = [readBandPixel(parallaxBandList[1], 2), parallaxFixedExpected, readBandPixel(parallaxBandList[2], 2)];
console.log("  시차 컨트롤 B 0, B 1, 기준 높이 0: " + formatPixels(result.parallaxControlCenters) + " (셈 " + formatPixels(parallaxControlExpected) + ")");
check(result.parallaxControlCenters.every((pixel, index) => isNear(pixel, parallaxControlExpected[index])), "컨트롤 B 0 은 반대쪽, B 1 은 높이 고정, 기준 높이 0 은 두 배로 옮김");

// 빛남 애니메이션.
console.log("  빛남 끔: " + result.emissionOff.join(", ") + ", 가운데 " + formatPixels(result.emissionPlainCenters) + ", 가운데 오른쪽 " + formatPixel(result.emissionPlainRight));
check(result.emissionOff.every((count) => count === 0), "흐름, 돌림, 시간 색 속도, 시점 색 몫이 0 인 빛남 꼴은 화소가 그대로");
check(result.emissionPlainCenters.every((pixel) => isNear(pixel, readBandPixel(2, 2))) && isNear(result.emissionPlainRight, readBandPixel(3, 2)), "빛남 텍스처 가운데 (2, 2), 가운데 오른쪽 (3, 2)");
const scrollExpected = [readBandPixel(3, 2), readBandPixel(2, 3), readBandPixel(2, 2)];
console.log("  빛남 흐름 [0.2, 0], [0, 0.2], 돌림 π/2: " + formatPixels(result.emissionScrollCenters) + " (셈 " + formatPixels(scrollExpected) + "), 돌림의 가운데 오른쪽 " + formatPixel(result.emissionRotationRight) + " (셈 " + formatPixel(readBandPixel(2, 3)) + ")");
check(result.emissionScrollCenters.every((pixel, index) => isNear(pixel, scrollExpected[index])), "frameTime 1 의 흐름은 띠를 옮기고 돌림은 가운데를 그대로 둠");
check(isNear(result.emissionRotationRight, readBandPixel(2, 3)), "돌림 π/2 는 가운데 오른쪽 u 0.7 을 v 0.7 로");
const colorTexel = readBandPixel(2, 2);
const colorShift = [0.5, 1, 0.25];
const readColorShiftPixel = (amount) => {
	return colorTexel.map((value, channel) => value * System.Math.pow(1 + (System.Math.pow(colorShift[channel], 2.2) - 1) * amount, 1 / 2.2));
};
const colorExpected = [readColorShiftPixel(1), readColorShiftPixel(0), readColorShiftPixel(0.75)];
console.log("  시간 색 속도 π/2, 3π/2, π/6: " + formatPixels(result.emissionColorCenters) + " (셈 " + formatPixels(colorExpected) + ")");
check(result.emissionColorCenters.every((pixel, index) => isNear(pixel, colorExpected[index])), "시간 색은 mix(1, 색, 0.5 + 0.5 sin(frameTime x 속도)) 를 곱함");
const pingPongExpected = [readBandPixel(3, 2), readBandPixel(0, 2), readBandPixel(3, 2)];
console.log("  왕복 frameTime 1.5: " + formatPixels(result.emissionEarlyCenters) + ", 2.5: " + formatPixels(result.emissionLateCenters) + " (셈 1.5 " + formatPixels(pingPongExpected) + ")");
check(result.emissionEarlyCenters.every((pixel, index) => isNear(pixel, pingPongExpected[index])), "왕복은 τ 0.5 로 (3, 2), 왕복이 아니면 u 가 감겨 (0, 2)");
check(isNear(result.emissionLateCenters[0], readBandPixel(3, 2)) && isNear(result.emissionLateCenters[2], readBandPixel(3, 2)) && isNear(result.emissionLateCenters[1], readBandPixel(2, 2)), "왕복은 frameTime 2.5 에서도 τ 0.5 라 (3, 2), 왕복이 아니면 u 가 1.5 로 감겨 (2, 2)");
const viewShift = [0.2, 0.4, 1];
const readViewShiftPixel = (amount) => {
	return viewShift.map((value) => 255 * System.Math.pow(1 + (System.Math.pow(value, 2.2) - 1) * amount * 0.5, 1 / 2.2));
};
const viewExpected = [readViewShiftPixel(1), readViewShiftPixel(0.5), readViewShiftPixel(0)];
console.log("  시점 색 몫 1, 0.5, 0 (N.V 0.5): " + formatPixels(result.viewShiftCenters) + " (셈 " + formatPixels(viewExpected) + ", 끔 " + formatPixels(result.viewPlainCenters) + ")");
check(result.viewPlainCenters.every((pixel) => isNear(pixel, [255, 255, 255])), "흰 빛남은 흰색");
check(result.viewShiftCenters.every((pixel, index) => isNear(pixel, viewExpected[index])), "시점 색은 mix(1, 색, (1 - N.V) x 몫) 을 곱함");
console.log("  두 엔진 견줄 화소: 해칭 " + formatPixels(result.hatchFirstCenters.concat(result.hatchSecondCenters, result.hatchThirdCenters)) + ", 시차 " + formatPixels(result.parallaxFixedCenters.concat(result.parallaxControlCenters)) + ", 빛남 " + formatPixels(result.emissionScrollCenters.concat([result.emissionRotationRight], result.emissionColorCenters, result.emissionEarlyCenters, result.emissionLateCenters, result.viewShiftCenters)));
console.log("툰 해칭, 시차, 빛남 애니메이션 크롬 시험 통과 (" + checkCount + " 검사)");
