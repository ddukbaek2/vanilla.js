//==============================================================================
// BackdropBlur 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/backdropblurchrome.test.mjs)
// - 러스트 판 짝: src/core/graphic.rs 의 gl_tests::backdrop_blur_draws_same_scene. (같은 장면, SCREEN_DUMP_PATH 로 남긴 화소를 견준다)
// - 줄무늬 바탕 위에 흐린 판 다섯(시그마 2, 6, 12, 24, 40, 둥근 모서리와 곧은 모서리, 하나는 반투명 흰 판을 덧칠)을 BackdropBlur 로 깔아
//   크롬이 같은 판을 div 의 CSS backdrop-filter: blur() 와 border-radius 로 그린 화면과 화소를 견준다. 화소 비율 1 과 2 에서 본다.
// - 판 테두리에서 1.5 화소 안의 화소는 빼고 견준다. (엔진 판 꼴은 앤티에일리어싱이 없고 크롬 div 는 있다)
// - 허용치: 엔진은 스키아와 같은 단계, 같은 칸 크기로 줄여 흐리지만 셰이더의 무게 셈(쌍선형 두 텍셀 묶기)과 8 비트 칸의 반올림이 조금 달라
//   줄이는 판에서 1 ~ 2 단계 차이가 난다. (맥 크롬 159 에서 줄이지 않는 시그마 2 는 0, 줄이는 판은 가장 큰 차이 2, 평균 0.32 이하)
//   판마다 가장 큰 차이와 평균 차이를 따로 본다. (값은 아래 CASE_LIST 의 maximumDifference, meanDifference)
// - 화면을 떠 올 칸의 형식 확인(getError, GPU 를 기다린다)은 첫 프레임에만 한다. 둘째 프레임부터 다섯째까지 부른 횟수가 늘지 않는다.
// - 판 밖 화소는 바이트까지 같다. 시그마 0 인 판은 아무것도 깔지 않는다. 품질 설정으로 끄면 대신 칠할 색을 칠한다.
// - 크롬 경로는 CHROME_PATH 로 바꿀 수 있다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser, readIsSoftwareRenderer } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 화면 크기. (기준 해상도, 화소 비율 1)
const WIDTH = 320;
const HEIGHT = 200;
// 바탕색.
const BACKGROUND_COLOR = [240, 240, 240];
// 바탕 무늬. (사각형 [왼쪽, 위, 폭, 높이], 색 [빨강, 초록, 파랑], 정수 자리라 두 화면이 바이트까지 같다)
const PATTERN_LIST = [];
for (let stripeX = 0; stripeX < WIDTH; stripeX += 16) {
	PATTERN_LIST.push({ rect: [stripeX, 0, 8, HEIGHT], color: [40, 90, 200] });
}
for (let bandY = 10; bandY < HEIGHT; bandY += 36) {
	PATTERN_LIST.push({ rect: [0, bandY, WIDTH, 10], color: [230, 60, 40] });
}
PATTERN_LIST.push({ rect: [60, 60, 30, 30], color: [20, 160, 60] });
PATTERN_LIST.push({ rect: [228, 132, 24, 40], color: [250, 210, 30] });
// 흐린 판. (사각형, 모서리 반지름, 시그마, 덧칠 색 또는 null, 허용치)
const CASE_LIST = [
	{ rect: [12, 14, 80, 56], roundSize: 0, sigma: 2, overlayColor: null, maximumDifference: 1, meanDifference: 0.05 },
	{ rect: [110, 14, 90, 56], roundSize: 12, sigma: 6, overlayColor: null, maximumDifference: 3, meanDifference: 0.5 },
	{ rect: [218, 14, 90, 70], roundSize: 20, sigma: 12, overlayColor: [255, 255, 255, 0.3], maximumDifference: 3, meanDifference: 0.5 },
	{ rect: [20, 100, 130, 84], roundSize: 16, sigma: 24, overlayColor: null, maximumDifference: 3, meanDifference: 0.5 },
	{ rect: [170, 104, 136, 80], roundSize: 0, sigma: 40, overlayColor: null, maximumDifference: 3, meanDifference: 0.5 },
];

const ENGINE_PAGE_SOURCE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}canvas{position:absolute;left:0;top:0;width:${WIDTH}px;height:${HEIGHT}px}</style><canvas id="mainCanvas"></canvas>
<script type="module">
const { Engine, EngineConfiguration, Scene, WorldNode, Vector2, Color, Pivot, Paint, BackdropBlur, ViewScaleMode } = await import("/import.js");
const PATTERN_LIST = ${JSON.stringify(PATTERN_LIST)};
const CASE_LIST = ${JSON.stringify(CASE_LIST)};
const parameters = new URLSearchParams(location.search);
const mode = parameters.get("mode") ?? "blur";
const CAPTURE_DRAWN_FRAME_COUNT = 5;
let drawnFrameCount = 0;
let errorReadCount = 0;
let firstFrameErrorReadCount = 0;
const originalGetError = WebGL2RenderingContext.prototype.getError;
WebGL2RenderingContext.prototype.getError = function () {
	errorReadCount += 1;
	return originalGetError.call(this);
};
function createBoxNode(parentNode, x, y, width, height) {
	const node = new WorldNode();
	parentNode.addChild(node);
	node.setPivot(Pivot.topLeft);
	node.setLocalPosition(Vector2.create(x, y));
	node.setContentSize(Vector2.create(width, height));
	return node;
}
class BlurScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();
		root.setContentSize(Vector2.create(${WIDTH}, ${HEIGHT}));
		const backgroundNode = createBoxNode(root, 0, 0, ${WIDTH}, ${HEIGHT});
		const backgroundPaint = backgroundNode.addComponent(Paint);
		backgroundPaint.setColor(Color.createFromBytes(${BACKGROUND_COLOR.join(", ")}, 255));
		for (const pattern of PATTERN_LIST) {
			const node = createBoxNode(root, pattern.rect[0], pattern.rect[1], pattern.rect[2], pattern.rect[3]);
			const paint = node.addComponent(Paint);
			paint.setColor(Color.createFromBytes(pattern.color[0], pattern.color[1], pattern.color[2], 255));
		}
		if (mode === "none") {
			return;
		}
		for (const caseData of CASE_LIST) {
			const node = createBoxNode(root, caseData.rect[0], caseData.rect[1], caseData.rect[2], caseData.rect[3]);
			const backdropBlur = node.addComponent(BackdropBlur);
			backdropBlur.setBlurSigma(mode === "zero" ? 0 : caseData.sigma);
			backdropBlur.setRoundSize(caseData.roundSize);
			backdropBlur.setFallbackColor("rgba(255, 255, 255, 0.5)");
			if (caseData.overlayColor !== null && mode !== "zero") {
				const paint = node.addComponent(Paint);
				paint.setColor(new Color(caseData.overlayColor[0] / 255, caseData.overlayColor[1] / 255, caseData.overlayColor[2] / 255, caseData.overlayColor[3]));
				paint.setRoundSize(caseData.roundSize);
			}
		}
	}
	draw(graphic) {
		drawnFrameCount += 1;
		if (drawnFrameCount === 2) {
			firstFrameErrorReadCount = errorReadCount;
		}
		graphic.setBackdropBlurEnabled(mode !== "fallback");
		if (drawnFrameCount === CAPTURE_DRAWN_FRAME_COUNT) {
			window.capturePromise = engine.requestFrameCapture(engine.getFrameNumber());
		}
		super.draw(graphic);
		if (drawnFrameCount === CAPTURE_DRAWN_FRAME_COUNT) {
			window.laterErrorReadCount = errorReadCount - firstFrameErrorReadCount;
			window.drawCallCount = graphic.getLastFrameDrawCallCount();
		}
	}
}
const engineConfiguration = new EngineConfiguration();
engineConfiguration.canvasId = "mainCanvas";
engineConfiguration.referenceResolutionSize = Vector2.create(${WIDTH}, ${HEIGHT});
const engine = new Engine(engineConfiguration);
engine.getViewManager().setViewScaleMode(ViewScaleMode.stretchShort);
engine.run(new BlurScene());
</script>`;

// 크롬 CSS 로 같은 판을 그리는 페이지. (무늬는 div 배경, 흐린 판은 div 의 backdrop-filter 와 border-radius)
const CSS_PAGE_SOURCE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:rgb(${BACKGROUND_COLOR.join(",")})}div{position:absolute}</style>
${PATTERN_LIST.map((pattern) => `<div style="left:${pattern.rect[0]}px;top:${pattern.rect[1]}px;width:${pattern.rect[2]}px;height:${pattern.rect[3]}px;background:rgb(${pattern.color.join(",")})"></div>`).join("\n")}
${CASE_LIST.map((caseData) => `<div style="left:${caseData.rect[0]}px;top:${caseData.rect[1]}px;width:${caseData.rect[2]}px;height:${caseData.rect[3]}px;border-radius:${caseData.roundSize}px;backdrop-filter:blur(${caseData.sigma}px);${caseData.overlayColor !== null ? `background:rgba(${caseData.overlayColor.join(",")})` : ""}"></div>`).join("\n")}`;

//==============================================================================
// 화소 가운데가 판 테두리에서 떨어진 거리. (둥근 사각형의 부호 거리, 안쪽이 양수)
//==============================================================================
function readInsideDistance(caseData, pointX, pointY) {
	const [left, top, rectWidth, rectHeight] = caseData.rect;
	const radius = Math.min(caseData.roundSize, rectWidth / 2, rectHeight / 2);
	const localX = Math.abs(pointX - (left + rectWidth / 2)) - (rectWidth / 2 - radius);
	const localY = Math.abs(pointY - (top + rectHeight / 2)) - (rectHeight / 2 - radius);
	const outsideLength = Math.hypot(Math.max(localX, 0), Math.max(localY, 0));
	return -(outsideLength + Math.min(Math.max(localX, localY), 0) - radius);
}

//==============================================================================
// 그림 주소를 화소로 풀기. (페이지 안에서 돈다)
//==============================================================================
async function decodeImageInPage(imageUrl) {
	const image = new Image();
	image.src = imageUrl;
	await image.decode();
	const canvas = new OffscreenCanvas(image.width, image.height);
	const context = canvas.getContext("2d");
	context.drawImage(image, 0, 0);
	return { width: image.width, height: image.height, pixels: Array.from(context.getImageData(0, 0, image.width, image.height).data) };
}

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end(ENGINE_PAGE_SOURCE);
		return;
	}
	if (requestPath === "/css") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end(CSS_PAGE_SOURCE);
		return;
	}
	if (requestPath === "/favicon.ico") {
		response.writeHead(204);
		response.end();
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
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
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

//==============================================================================
// 엔진 화면 찍기. (모드: blur 흐린 판, none 판 없음, zero 시그마 0, fallback 품질에서 끔)
//==============================================================================
async function captureEngineScreen(mode, deviceScaleFactor) {
	const enginePage = await browser.newPage();
	await enginePage.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: deviceScaleFactor });
	const errorList = [];
	enginePage.on("pageerror", (error) => errorList.push(error.message));
	enginePage.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warning") {
			errorList.push(message.text());
		}
	});
	await gotoPage(enginePage, "http://127.0.0.1:" + port + "/?mode=" + mode);
	await enginePage.waitForFunction(() => window.capturePromise !== undefined && window.drawCallCount !== undefined);
	const engineDataUrl = await enginePage.evaluate(() => window.capturePromise);
	const engineResult = await enginePage.evaluate(decodeImageInPage, engineDataUrl);
	engineResult.drawCallCount = await enginePage.evaluate(() => window.drawCallCount);
	engineResult.laterErrorReadCount = await enginePage.evaluate(() => window.laterErrorReadCount);
	await enginePage.close();
	checkEqual(errorList.join("\n"), "", "엔진 장면 오류 (" + mode + ")");
	checkEqual(engineResult.width, WIDTH * deviceScaleFactor, "엔진 화면 폭 (" + mode + ")");
	checkEqual(engineResult.height, HEIGHT * deviceScaleFactor, "엔진 화면 높이 (" + mode + ")");
	return engineResult;
}

//==============================================================================
// 크롬 CSS 화면 찍기.
//==============================================================================
async function captureCssScreen(deviceScaleFactor) {
	const cssPage = await browser.newPage();
	await cssPage.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: deviceScaleFactor });
	await gotoPage(cssPage, "http://127.0.0.1:" + port + "/css");
	const cssScreenshot = await cssPage.screenshot({ type: "png", encoding: "base64", clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
	const cssResult = await cssPage.evaluate(decodeImageInPage, "data:image/png;base64," + cssScreenshot);
	await cssPage.close();
	checkEqual(cssResult.width, WIDTH * deviceScaleFactor, "CSS 화면 폭");
	return cssResult;
}

//==============================================================================
// 엔진 화면과 크롬 CSS 화면 견주기. (판마다 테두리에서 1.5 화소 안을 뺀 안쪽 화소를 견주고, 판 밖 화소는 바이트까지 견준다)
//==============================================================================
function compareScreens(engineResult, cssResult, deviceScaleFactor) {
	const screenWidth = WIDTH * deviceScaleFactor;
	const screenHeight = HEIGHT * deviceScaleFactor;
	const caseStatisticsList = CASE_LIST.map(() => ({ comparedPixelCount: 0, maximumDifference: 0, differenceSum: 0 }));
	let outsideDifferentCount = 0;
	let outsidePixelCount = 0;
	for (let pixelY = 0; pixelY < screenHeight; ++pixelY) {
		for (let pixelX = 0; pixelX < screenWidth; ++pixelX) {
			const pixelOffset = (pixelY * screenWidth + pixelX) * 4;
			let caseIndex = -1;
			let isNearEdge = false;
			for (let index = 0; index < CASE_LIST.length; ++index) {
				const insideDistance = readInsideDistance(CASE_LIST[index], (pixelX + 0.5) / deviceScaleFactor, (pixelY + 0.5) / deviceScaleFactor) * deviceScaleFactor;
				if (Math.abs(insideDistance) < 1.5) {
					isNearEdge = true;
				}
				else if (insideDistance > 0) {
					caseIndex = index;
				}
			}
			if (isNearEdge) {
				continue;
			}
			if (caseIndex < 0) {
				outsidePixelCount += 1;
				for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
					if (engineResult.pixels[pixelOffset + channelIndex] !== cssResult.pixels[pixelOffset + channelIndex]) {
						outsideDifferentCount += 1;
						break;
					}
				}
				continue;
			}
			const caseStatistics = caseStatisticsList[caseIndex];
			for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
				const difference = Math.abs(engineResult.pixels[pixelOffset + channelIndex] - cssResult.pixels[pixelOffset + channelIndex]);
				caseStatistics.maximumDifference = Math.max(caseStatistics.maximumDifference, difference);
				caseStatistics.differenceSum += difference;
			}
			caseStatistics.comparedPixelCount += 1;
		}
	}
	const pixelCountScale = deviceScaleFactor * deviceScaleFactor;
	for (let caseIndex = 0; caseIndex < CASE_LIST.length; ++caseIndex) {
		const caseData = CASE_LIST[caseIndex];
		const caseStatistics = caseStatisticsList[caseIndex];
		const meanDifference = caseStatistics.differenceSum / (caseStatistics.comparedPixelCount * 3);
		const label = `화소 비율 ${deviceScaleFactor} 시그마 ${caseData.sigma}`;
		console.log(`${label}: 견준 화소 ${caseStatistics.comparedPixelCount}, 가장 큰 차이 ${caseStatistics.maximumDifference}, 평균 ${meanDifference.toFixed(4)}`);
		check(caseStatistics.comparedPixelCount > 2000 * pixelCountScale, `${label} 견준 화소 수 (${caseStatistics.comparedPixelCount})`);
		if (isSoftwareRenderer) {
			continue;
		}
		check(caseStatistics.maximumDifference <= caseData.maximumDifference, `${label} 크롬 backdrop-filter 와의 가장 큰 차이 (${caseStatistics.maximumDifference})`);
		check(meanDifference <= caseData.meanDifference, `${label} 크롬 backdrop-filter 와의 평균 차이 (${meanDifference})`);
	}
	console.log(`화소 비율 ${deviceScaleFactor} 판 밖 화소 ${outsidePixelCount}, 다른 화소 ${outsideDifferentCount}`);
	check(outsidePixelCount > 20000 * pixelCountScale, `판 밖 화소 수 (${outsidePixelCount})`);
	checkEqual(outsideDifferentCount, 0, `화소 비율 ${deviceScaleFactor} 판 밖 화소는 크롬과 바이트까지 같다`);
}

// 소프트웨어 렌더러(GPU 가 없는 기계)의 크롬은 CSS 흐림을 GPU 가 아닌 길로 칠해 근사가 다르다. (엔진 그림은 GPU 와 한 단계 안에서 같다) 그때는 CSS 와의 차이를 찍기만 하고 상한은 보지 않는다.
const isSoftwareRenderer = await readIsSoftwareRenderer(browser);
if (isSoftwareRenderer) {
	console.log("건너뜀: 소프트웨어 렌더러라 크롬 backdrop-filter 와의 차이 상한은 보지 않음");
}
try {
	const engineResult = await captureEngineScreen("blur", 1);
	const noneResult = await captureEngineScreen("none", 1);
	const zeroResult = await captureEngineScreen("zero", 1);
	const fallbackResult = await captureEngineScreen("fallback", 1);
	const cssResult = await captureCssScreen(1);
	if (process.env.SCREEN_DUMP_PATH) {
		fs.writeFileSync(process.env.SCREEN_DUMP_PATH, Buffer.from(engineResult.pixels));
	}
	compareScreens(engineResult, cssResult, 1);
	checkEqual(engineResult.laterErrorReadCount, 0, "둘째 프레임부터 getError 를 부르지 않는다");
	console.log(`드로 콜 흐림 ${engineResult.drawCallCount}, 판 없음 ${noneResult.drawCallCount}`);

	// 화소 비율 2. (시그마가 변환 배율만큼 화소로 커진다, 크롬도 기기 화소로 흐린다)
	const doubleEngineResult = await captureEngineScreen("blur", 2);
	const doubleCssResult = await captureCssScreen(2);
	compareScreens(doubleEngineResult, doubleCssResult, 2);

	// 시그마 0 은 아무것도 깔지 않아 판 없는 화면과 바이트까지 같고 드로 콜도 같다.
	checkEqual(Buffer.from(zeroResult.pixels).equals(Buffer.from(noneResult.pixels)), true, "시그마 0 은 판 없는 화면과 같다");
	checkEqual(zeroResult.drawCallCount, noneResult.drawCallCount, "시그마 0 의 드로 콜");
	// 흐림이 실제로 무늬를 바꾼다. (첫 판 가운데)
	const centerOffset = ((14 + 28) * WIDTH + (12 + 40)) * 4;
	check(engineResult.pixels.slice(centerOffset, centerOffset + 3).join(",") !== noneResult.pixels.slice(centerOffset, centerOffset + 3).join(","), "흐린 판 가운데가 바탕과 다르다");
	// 품질에서 끄면 대신 칠할 색(흰색 알파 0.5)을 칠한다. (첫 판 가운데의 바탕 위)
	const fallbackExpected = [0, 1, 2].map((channelIndex) => Math.round(noneResult.pixels[centerOffset + channelIndex] * 0.5 + 255 * 0.5));
	const fallbackPixel = fallbackResult.pixels.slice(centerOffset, centerOffset + 3);
	check(fallbackPixel.every((value, channelIndex) => Math.abs(value - fallbackExpected[channelIndex]) <= 1), `품질에서 끈 판은 대신 칠할 색 (${fallbackPixel.join(",")}, 기대 ${fallbackExpected.join(",")})`);
}
finally {
	await browser.close();
	server.close();
}
finish("backdropblurchrome");
