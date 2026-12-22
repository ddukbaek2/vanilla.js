//==============================================================================
// 툰 여러 줄 램프와 반사 램프의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonramprowschrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 구를 화면 세 칸에 하나씩 그린다. 해는 앞(카메라 쪽)에서 오고 바탕빛(하늘, 땅)과 채움 빛은 0 이다.
// - 끈 값은 화소가 그대로다: 램프 텍스처가 없는 빛 묶음의 rampRow, rampRowFromControl, specularRampOffsetStrength, 한 줄 램프 텍스처(rowCount 1)의 rampRow 는 주지 않은 그리기와 같다.
// - 줄 고르기: 세 줄 램프 텍스처의 rampRow r 은 그 줄만 한 줄 텍스처로 준 그리기와 화소가 같다. 0.6 은 1 로 반올림하고 7 은 마지막 줄로 막는다.
//   가운데 화소는 고른 줄의 마지막 텍셀이다. (흰 구, 앞 해의 반 램버트 좌표 1, 감마 색 공간의 왕복)
// - 컨트롤 텍스처 G 로 줄 고르기: G 0, 128, 255 는 rampRow 0, 1, 2 와 화소가 같다. (G x (확산 줄 수 - 1) 을 반올림) 컨트롤 텍스처가 없으면 rampRow 를 쓴다.
// - 반사 램프 칸: 검은 구의 가운데 화소(블린 퐁 값이 1 에 가깝다)는 마지막 칸 색 c 의 255 x c^(1 / 2.2) 다. 비우면 칸을 주기 전과 같다.
// - 램프 텍스처의 반사 줄: 확산 두 줄 아래 반사 두 줄의 텍스처에서 검은 구의 가운데 화소는 고른 줄의 반사 줄 색이다. 반사 칸이 같이 있어도 텍스처가 먼저다.
// - 좌표 옮김: 마스크 A 255 와 세기 -0.5 는 가운데 좌표를 0.5 로 내려 가운데 칸 색이 된다. A 128 은 거의 옮기지 않고, 세기 0 은 마스크만 준 그리기와 같다.
// - GL 오류가 없다. 탐침 화소는 러스트 판 tests/toonramprows.rs 와 같은 값이다.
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
		response.end("<!doctype html><title>toon ramp rows</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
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
		const geometry = createSphereGeometry(0.62, 48, 24);
		const whiteBuilder = new MeshBuilder();
		whiteBuilder.addPart(geometry, Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const whiteMesh = renderer.createMesh(whiteBuilder.readArrays());
		const blackBuilder = new MeshBuilder();
		blackBuilder.addPart(geometry, Matrix4.createIdentity(), "#000000", { hasOutline: false });
		const blackMesh = renderer.createMesh(blackBuilder.readArrays());
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, width / height, 0.1, 50);
		// 텍스처 짓기. (텍셀 줄, 거르지 않음)
		const createTexture = (textureWidth, rowList, isColorData) => {
			const data = new Uint8Array(rowList.flat(2));
			return renderer.createTexture({ width: textureWidth, height: rowList.length, data: data }, { isMipmapped: false, isRepeated: false, isFiltered: false, isColorData: isColorData });
		};
		// 확산 줄: 왼쪽이 어둡고 오른쪽이 밝다. (마지막 텍셀이 줄마다 다르다, 밝기 범위가 있어야 해의 받는 몫이 1 이 된다)
		const diffuseRowList = [
			[[20, 20, 20, 255], [80, 70, 60, 255], [160, 140, 120, 255], [255, 200, 150, 255]],
			[[20, 20, 20, 255], [60, 80, 90, 255], [120, 160, 190, 255], [150, 220, 255, 255]],
			[[20, 20, 20, 255], [70, 90, 60, 255], [140, 180, 120, 255], [200, 255, 180, 255]],
		];
		const rowsTexture = createTexture(4, diffuseRowList, true);
		const singleRowTextureList = diffuseRowList.map((row) => createTexture(4, [row], true));
		// 반사 줄: 확산 두 줄 아래 같은 수. (줄마다 한 색)
		const specularRowsTexture = createTexture(4, [diffuseRowList[0], diffuseRowList[1], [[200, 120, 60, 255], [200, 120, 60, 255], [200, 120, 60, 255], [200, 120, 60, 255]], [[60, 160, 230, 255], [60, 160, 230, 255], [60, 160, 230, 255], [60, 160, 230, 255]]], true);
		const controlTextureList = [0, 128, 255].map((green) => createTexture(1, [[[0, green, 0, 255]]], false));
		const maskFull = createTexture(1, [[[255, 255, 255, 255]]], false);
		const maskHalf = createTexture(1, [[[255, 255, 255, 128]]], false);
		const baseOptions = { rimScale: 0, hasOutline: false };
		const readFrame = (mesh, optionsList) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			optionsList.forEach((options, index) => {
				renderer.drawMesh(mesh, Matrix4.createTranslation(-1.6 + 1.6 * index, 0, 0), Object.assign({}, baseOptions, options));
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
		const readCenter = (pixels) => {
			const index = (100 * width + 240) * 4;
			return [pixels[index], pixels[index + 1], pixels[index + 2]];
		};
		const frames = {};
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		renderer.setSpecular(0, 16, 0);
		// 끈 값: 램프 텍스처가 없는 빛 묶음.
		frames.plain = readFrame(whiteMesh, [{}, {}, { maskTexture: maskFull }]);
		frames.offDraw = readFrame(whiteMesh, [{ rampRow: 2 }, { rampRowFromControl: true, controlTexture: controlTextureList[2] }, { maskTexture: maskFull, specularRampOffsetStrength: 0.7 }]);
		// 끈 값: 한 줄 램프 텍스처.
		renderer.setRampTexture(singleRowTextureList[0]);
		frames.oneRow = readFrame(whiteMesh, [{}, {}, {}]);
		renderer.setRampTexture(singleRowTextureList[0], true, { rowCount: 1 });
		frames.oneRowOptions = readFrame(whiteMesh, [{ rampRow: 1 }, { rampRowFromControl: true, controlTexture: controlTextureList[2] }, { rampRow: 2 }]);
		// 줄 고르기.
		renderer.setRampTexture(rowsTexture, true, { rowCount: 3 });
		frames.rows = readFrame(whiteMesh, [{ rampRow: 0 }, { rampRow: 1 }, { rampRow: 2 }]);
		frames.rowsRound = readFrame(whiteMesh, [{}, { rampRow: 0.6 }, { rampRow: 7 }]);
		frames.control = readFrame(whiteMesh, controlTextureList.map((controlTexture) => ({ rampRowFromControl: true, controlTexture: controlTexture })));
		frames.controlMissing = readFrame(whiteMesh, [{ rampRowFromControl: true }, { rampRowFromControl: true, rampRow: 1 }, { controlTexture: controlTextureList[0], rampRow: 2 }]);
		const rowReferenceList = singleRowTextureList.map((texture) => {
			renderer.setRampTexture(texture);
			return readFrame(whiteMesh, [{}, {}, {}]);
		});
		// 반사 램프 칸. (검은 구라 가운데 화소는 하이라이트뿐)
		renderer.setRampTexture(null);
		renderer.setSpecular(1, 16, 0);
		frames.specularPlain = readFrame(blackMesh, [{}, {}, {}]);
		renderer.setSpecularRamp({ positions: [0, 0.3, 0.8], colors: [[0, 0, 0], [0.05, 0.2, 0.6], [0.25, 0.5, 1]], feathers: [0, 0, 0] });
		frames.specularStops = readFrame(blackMesh, [{}, {}, {}]);
		// 좌표 옮김. (마스크 R 1 은 하이라이트 그대로)
		frames.maskOnly = readFrame(blackMesh, [{}, { maskTexture: maskFull }, {}]);
		frames.offsetZero = readFrame(blackMesh, [{}, { maskTexture: maskFull, specularRampOffsetStrength: 0 }, {}]);
		frames.offsetDown = readFrame(blackMesh, [{}, { maskTexture: maskFull, specularRampOffsetStrength: -0.5 }, {}]);
		frames.offsetHalf = readFrame(blackMesh, [{}, { maskTexture: maskHalf, specularRampOffsetStrength: -0.5 }, {}]);
		// 램프 텍스처의 반사 줄. (반사 칸이 남아 있어도 텍스처가 먼저)
		renderer.setRampTexture(specularRowsTexture, true, { rowCount: 2, hasSpecularRows: true });
		frames.specularRowsFirst = readFrame(blackMesh, [{}, { rampRow: 0 }, {}]);
		frames.specularRowsSecond = readFrame(blackMesh, [{}, { rampRow: 1 }, {}]);
		renderer.clearSpecularRamp();
		frames.specularRowsNoStops = readFrame(blackMesh, [{}, { rampRow: 1 }, {}]);
		renderer.setRampTexture(null);
		frames.specularCleared = readFrame(blackMesh, [{}, {}, {}]);
		const error = webGL2RenderingContext.getError();
		const readColumnDifference = (frameList, columnIndex) => {
			return countDifferences(frameList[0], frameList[1])[columnIndex];
		};
		return {
			error: error,
			offDraw: countDifferences(frames.plain, frames.offDraw),
			oneRow: countDifferences(frames.oneRow, frames.oneRowOptions),
			rowVisible: countDifferences(frames.oneRow, frames.rows),
			rowReference: [0, 1, 2].map((index) => readColumnDifference([rowReferenceList[index], frames.rows], index)),
			rowsRound: countDifferences(frames.rows, frames.rowsRound),
			control: countDifferences(frames.rows, frames.control),
			controlMissing: countDifferences(frames.rows, frames.controlMissing),
			specularStopsVisible: countDifferences(frames.specularPlain, frames.specularStops),
			specularCleared: countDifferences(frames.specularPlain, frames.specularCleared),
			maskOnly: countDifferences(frames.specularStops, frames.maskOnly),
			offsetZero: countDifferences(frames.maskOnly, frames.offsetZero),
			offsetDownVisible: countDifferences(frames.maskOnly, frames.offsetDown),
			specularRowsNoStops: countDifferences(frames.specularRowsSecond, frames.specularRowsNoStops),
			rowCenterList: [frames.rows, frames.rowsRound].map(readCenter),
			specularPlainCenter: readCenter(frames.specularPlain),
			specularStopsCenter: readCenter(frames.specularStops),
			offsetDownCenter: readCenter(frames.offsetDown),
			offsetHalfCenter: readCenter(frames.offsetHalf),
			specularRowsFirstCenter: readCenter(frames.specularRowsFirst),
			specularRowsSecondCenter: readCenter(frames.specularRowsSecond),
		};
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

const isNear = (pixel, expected) => {
	return pixel.every((value, channel) => Math.abs(value - expected[channel]) <= 1);
};
const formatPixel = (pixel) => {
	return "(" + pixel.map((value) => (Number.isInteger(value) ? value : value.toFixed(1))).join(", ") + ")";
};
// 선형 색 c 의 감마 화소. (255 x c^(1 / 2.2))
const readGammaPixel = (color) => {
	return color.map((value) => 255 * Math.pow(value, 1 / 2.2));
};
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");

console.log("  끈 값 (램프 텍스처 없는 빛 묶음의 rampRow, G 줄 고르기, 좌표 옮김): 칸마다 다른 화소 " + result.offDraw.join(", ") + ", 한 줄 텍스처 rowCount 1 " + result.oneRow.join(", "));
check(result.offDraw.every((count) => count === 0), "램프 텍스처가 없는 빛 묶음에서 세 꼴은 주지 않은 그리기와 화소가 같음");
check(result.oneRow.every((count) => count === 0), "한 줄 램프 텍스처는 rowCount 1 옵션과 rampRow 에도 화소가 같음");

console.log("  줄 고르기: 한 줄 텍스처와 다른 화소 " + result.rowVisible.join(", ") + ", 줄마다 한 줄 텍스처 견줌 " + result.rowReference.join(", ") + ", 0.6 과 7 " + result.rowsRound.join(", "));
check(result.rowVisible[0] === 0 && result.rowVisible[1] > 2000 && result.rowVisible[2] > 2000, "줄 0 은 첫 줄 텍스처와 같고 줄 1, 2 는 다름");
check(result.rowReference.every((count) => count === 0), "rampRow r 은 그 줄만 준 한 줄 텍스처와 화소가 같음");
check(result.rowsRound.every((count) => count === 0), "rampRow 0.6 은 1, 7 은 마지막 줄 2");
const rowExpected = [150, 220, 255];
console.log("  줄 1 가운데 화소 " + formatPixel(result.rowCenterList[0]) + " (셈 " + formatPixel(rowExpected) + ")");
check(isNear(result.rowCenterList[0], rowExpected) && isNear(result.rowCenterList[1], rowExpected), "줄 1 의 가운데 화소는 그 줄의 마지막 텍셀");

console.log("  컨트롤 텍스처 G (0, 128, 255): rampRow 0, 1, 2 견줌 " + result.control.join(", ") + ", 컨트롤 텍스처 없음과 끈 꼴 " + result.controlMissing.join(", "));
check(result.control.every((count) => count === 0), "G x (확산 줄 수 - 1) 을 반올림한 줄과 화소가 같음");
check(result.controlMissing.every((count) => count === 0), "컨트롤 텍스처가 없거나 rampRowFromControl 을 끄면 rampRow 를 씀");

const stopExpected = readGammaPixel([0.25, 0.5, 1]);
const middleExpected = readGammaPixel([0.05, 0.2, 0.6]);
console.log("  반사 램프 칸: 칸 없는 하이라이트와 다른 화소 " + result.specularStopsVisible.join(", ") + ", 비운 뒤 " + result.specularCleared.join(", ") + ", 가운데 " + formatPixel(result.specularStopsCenter) + " (셈 " + formatPixel(stopExpected) + "), 칸 없음 가운데 " + formatPixel(result.specularPlainCenter));
check(result.specularStopsVisible[1] > 500, "반사 램프 칸이 하이라이트 색과 띠를 바꿈");
check(result.specularCleared.every((count) => count === 0), "clearSpecularRamp 뒤에는 칸을 주기 전과 같음");
check(isNear(result.specularStopsCenter, stopExpected), "가운데 화소는 마지막 칸 색");
check(isNear(result.specularPlainCenter, [255, 255, 255]), "칸 없는 가운데 화소는 흰 하이라이트");

console.log("  좌표 옮김: 마스크만과 칸 견줌 " + result.maskOnly.join(", ") + ", 세기 0 " + result.offsetZero.join(", ") + ", 세기 -0.5 와 다른 화소 " + result.offsetDownVisible.join(", ") + ", 가운데 " + formatPixel(result.offsetDownCenter) + " (셈 " + formatPixel(middleExpected) + "), A 128 가운데 " + formatPixel(result.offsetHalfCenter));
check(result.maskOnly.every((count) => count === 0), "마스크 R 1 은 하이라이트 그대로");
check(result.offsetZero.every((count) => count === 0), "세기 0 은 마스크만 준 그리기와 같음");
check(result.offsetDownVisible[1] > 500, "세기 -0.5 가 램프 좌표를 옮김");
check(isNear(result.offsetDownCenter, middleExpected), "A 255 세기 -0.5 의 가운데 화소는 가운데 칸 색");
check(isNear(result.offsetHalfCenter, stopExpected), "A 128 은 거의 옮기지 않아 가운데 화소는 마지막 칸 색");

console.log("  램프 텍스처 반사 줄: 줄 0 가운데 " + formatPixel(result.specularRowsFirstCenter) + " (셈 (200, 120, 60)), 줄 1 가운데 " + formatPixel(result.specularRowsSecondCenter) + " (셈 (60, 160, 230)), 칸을 비운 것과 견줌 " + result.specularRowsNoStops.join(", "));
check(isNear(result.specularRowsFirstCenter, [200, 120, 60]) && isNear(result.specularRowsSecondCenter, [60, 160, 230]), "가운데 화소는 고른 줄의 반사 줄 색");
check(result.specularRowsNoStops.every((count) => count === 0), "반사 칸이 있어도 램프 텍스처의 반사 줄이 먼저");
console.log("  두 엔진 견줄 화소: 줄 1 " + formatPixel(result.rowCenterList[0]) + ", 반사 칸 " + formatPixel(result.specularStopsCenter) + ", 옮김 " + formatPixel(result.offsetDownCenter) + ", 반사 줄 " + formatPixel(result.specularRowsFirstCenter) + " " + formatPixel(result.specularRowsSecondCenter));
console.log("툰 여러 줄 램프와 반사 램프 크롬 시험 통과 (" + checkCount + " 검사)");
