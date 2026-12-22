//==============================================================================
// BoxShadow 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/boxshadowchrome.test.mjs)
// - 러스트 판 짝: src/core/graphic.rs 의 gl_tests::box_shadow_draws_same_scene. (같은 장면, SCREEN_DUMP_PATH 로 남긴 화소를 견준다)
// - 흰 둥근 판 넷(흐림만, 작은 모서리에 번짐과 흐림, 흐림 없이 번짐만, 음수 번짐과 큰 흐림)을 BoxShadow 와 Paint 로 그려
//   크롬이 같은 판을 div 의 CSS box-shadow 와 border-radius 로 그린 화면과 화소를 견준다.
// - 판 테두리에서 1.5 화소 안의 화소는 빼고 견준다. (엔진 Paint 는 앤티에일리어싱이 없고 크롬 div 는 있다)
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
// 판 넷. (사각형, 모서리 반지름, 그림자 색 [빨강, 초록, 파랑, 알파], 밀기, 흐림 반경, 번짐)
const CASE_LIST = [
	{ rect: [30, 30, 100, 60], roundSize: 12, color: [0, 0, 0, 0.5], offset: [0, 6], blurRadius: 16, spreadRadius: 0 },
	{ rect: [190, 30, 100, 60], roundSize: 4, color: [30, 60, 200, 0.6], offset: [8, -4], blurRadius: 10, spreadRadius: 6 },
	{ rect: [40, 125, 90, 45], roundSize: 4, color: [0, 0, 0, 0.8], offset: [4, 4], blurRadius: 0, spreadRadius: 8 },
	{ rect: [190, 120, 100, 50], roundSize: 20, color: [0, 0, 0, 0.7], offset: [0, 0], blurRadius: 20, spreadRadius: -6 },
];

const ENGINE_PAGE_SOURCE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}canvas{position:absolute;left:0;top:0;width:${WIDTH}px;height:${HEIGHT}px}</style><canvas id="mainCanvas"></canvas>
<script type="module">
const { Engine, EngineConfiguration, Scene, WorldNode, Vector2, Color, Pivot, Paint, BoxShadow, ViewScaleMode } = await import("/import.js");
const CASE_LIST = ${JSON.stringify(CASE_LIST)};
const CAPTURE_DRAWN_FRAME_COUNT = 5;
let drawnFrameCount = 0;
function createBoxNode(parentNode, x, y, width, height) {
	const node = new WorldNode();
	parentNode.addChild(node);
	node.setPivot(Pivot.topLeft);
	node.setLocalPosition(Vector2.create(x, y));
	node.setContentSize(Vector2.create(width, height));
	return node;
}
class ShadowScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();
		root.setContentSize(Vector2.create(${WIDTH}, ${HEIGHT}));
		const backgroundNode = createBoxNode(root, 0, 0, ${WIDTH}, ${HEIGHT});
		const backgroundPaint = backgroundNode.addComponent(Paint);
		backgroundPaint.setColor(Color.createFromBytes(${BACKGROUND_COLOR.join(", ")}, 255));
		for (const caseData of CASE_LIST) {
			const node = createBoxNode(root, caseData.rect[0], caseData.rect[1], caseData.rect[2], caseData.rect[3]);
			const boxShadow = node.addComponent(BoxShadow);
			boxShadow.setColor(new Color(caseData.color[0] / 255, caseData.color[1] / 255, caseData.color[2] / 255, caseData.color[3]));
			boxShadow.setOffset(Vector2.create(caseData.offset[0], caseData.offset[1]));
			boxShadow.setBlurRadius(caseData.blurRadius);
			boxShadow.setSpreadRadius(caseData.spreadRadius);
			boxShadow.setRoundSize(caseData.roundSize);
			const paint = node.addComponent(Paint);
			paint.setColor("#ffffff");
			paint.setRoundSize(caseData.roundSize);
		}
	}
	draw(graphic) {
		drawnFrameCount += 1;
		if (drawnFrameCount === CAPTURE_DRAWN_FRAME_COUNT) {
			window.capturePromise = engine.requestFrameCapture(engine.getFrameNumber());
		}
		super.draw(graphic);
	}
}
const engineConfiguration = new EngineConfiguration();
engineConfiguration.canvasId = "mainCanvas";
engineConfiguration.referenceResolutionSize = Vector2.create(${WIDTH}, ${HEIGHT});
const engine = new Engine(engineConfiguration);
engine.getViewManager().setViewScaleMode(ViewScaleMode.stretchShort);
engine.run(new ShadowScene());
</script>`;

// 크롬 CSS 로 같은 판을 그리는 페이지. (div 의 box-shadow 와 border-radius, 판은 흰색)
const CSS_PAGE_SOURCE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:rgb(${BACKGROUND_COLOR.join(",")})}div{position:absolute;background:#ffffff}</style>
${CASE_LIST.map((caseData) => `<div style="left:${caseData.rect[0]}px;top:${caseData.rect[1]}px;width:${caseData.rect[2]}px;height:${caseData.rect[3]}px;border-radius:${caseData.roundSize}px;box-shadow:${caseData.offset[0]}px ${caseData.offset[1]}px ${caseData.blurRadius}px ${caseData.spreadRadius}px rgba(${caseData.color.join(",")})"></div>`).join("\n")}`;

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

try {
	// 엔진 화면.
	const enginePage = await browser.newPage();
	await enginePage.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
	const errorList = [];
	enginePage.on("pageerror", (error) => errorList.push(error.message));
	enginePage.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warning") {
			errorList.push(message.text());
		}
	});
	await gotoPage(enginePage, "http://127.0.0.1:" + port + "/");
	await enginePage.waitForFunction(() => window.capturePromise !== undefined);
	const engineDataUrl = await enginePage.evaluate(() => window.capturePromise);
	const engineResult = await enginePage.evaluate(decodeImageInPage, engineDataUrl);
	await enginePage.close();

	// 크롬 CSS 화면.
	const cssPage = await browser.newPage();
	await cssPage.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
	await gotoPage(cssPage, "http://127.0.0.1:" + port + "/css");
	const cssScreenshot = await cssPage.screenshot({ type: "png", encoding: "base64", clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
	const cssResult = await cssPage.evaluate(decodeImageInPage, "data:image/png;base64," + cssScreenshot);
	await cssPage.close();

	checkEqual(errorList.join("\n"), "", "엔진 장면 오류");
	checkEqual(engineResult.width, WIDTH, "엔진 화면 폭");
	checkEqual(engineResult.height, HEIGHT, "엔진 화면 높이");
	checkEqual(cssResult.width, WIDTH, "CSS 화면 폭");
	if (process.env.SCREEN_DUMP_PATH) {
		fs.writeFileSync(process.env.SCREEN_DUMP_PATH, Buffer.from(engineResult.pixels));
	}

	// 판 테두리에서 1.5 화소 안을 뺀 모든 화소를 견준다.
	let comparedPixelCount = 0;
	let shadowPixelCount = 0;
	let maximumDifference = 0;
	let differenceSum = 0;
	let largeDifferenceCount = 0;
	for (let pixelY = 0; pixelY < HEIGHT; ++pixelY) {
		for (let pixelX = 0; pixelX < WIDTH; ++pixelX) {
			const isNearEdge = CASE_LIST.some((caseData) => Math.abs(readInsideDistance(caseData, pixelX + 0.5, pixelY + 0.5)) < 1.5);
			if (isNearEdge) {
				continue;
			}
			const pixelOffset = (pixelY * WIDTH + pixelX) * 4;
			let pixelDifference = 0;
			let isShadowPixel = false;
			for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
				const enginePixel = engineResult.pixels[pixelOffset + channelIndex];
				const difference = Math.abs(enginePixel - cssResult.pixels[pixelOffset + channelIndex]);
				pixelDifference = Math.max(pixelDifference, difference);
				differenceSum += difference;
				if (cssResult.pixels[pixelOffset + channelIndex] !== BACKGROUND_COLOR[channelIndex] && cssResult.pixels[pixelOffset + channelIndex] !== 255) {
					isShadowPixel = true;
				}
			}
			maximumDifference = Math.max(maximumDifference, pixelDifference);
			if (pixelDifference > 2) {
				largeDifferenceCount += 1;
			}
			if (isShadowPixel) {
				shadowPixelCount += 1;
			}
			comparedPixelCount += 1;
		}
	}
	const meanDifference = differenceSum / (comparedPixelCount * 3);
	console.log(`견준 화소 ${comparedPixelCount}, 그림자 화소 ${shadowPixelCount}, 가장 큰 차이 ${maximumDifference}, 평균 ${meanDifference.toFixed(4)}, 2 넘게 다른 화소 ${largeDifferenceCount}`);
	check(comparedPixelCount > 55000, `견준 화소 수 (${comparedPixelCount})`);
	check(shadowPixelCount > 15000, `그림자 화소 수 (${shadowPixelCount})`);
	// 소프트웨어 렌더러(GPU 가 없는 기계)의 크롬은 CSS 흐림을 GPU 가 아닌 길로 칠해 근사가 다르다. (엔진 그림은 GPU 와 한 단계 안에서 같다) 그때는 CSS 와의 차이를 찍기만 하고 상한은 보지 않는다.
	if (await readIsSoftwareRenderer(browser)) {
		console.log("건너뜀: 소프트웨어 렌더러라 크롬 CSS box-shadow 와의 차이 상한은 보지 않음");
	}
	else {
		check(maximumDifference <= 3, `크롬 CSS box-shadow 와의 가장 큰 차이 (${maximumDifference})`);
		check(meanDifference <= 0.5, `크롬 CSS box-shadow 와의 평균 차이 (${meanDifference})`);
	}

	// 흐림 없는 그림자의 귀퉁이: 번진 꼴 왼쪽 위(36, 121) 바로 안쪽은 바탕, 모서리에서 떨어진 안쪽은 그림자 색이다.
	const hardShadowCornerOffset = (121 * WIDTH + 36) * 4;
	checkEqual(engineResult.pixels.slice(hardShadowCornerOffset, hardShadowCornerOffset + 3).join(","), BACKGROUND_COLOR.join(","), "번진 그림자 둥근 귀퉁이 밖");
	const hardShadowInsideOffset = (150 * WIDTH + 37) * 4;
	checkEqual(engineResult.pixels.slice(hardShadowInsideOffset, hardShadowInsideOffset + 3).join(","), "48,48,48", "흐림 없는 그림자 안");
}
finally {
	await browser.close();
	server.close();
}
finish("boxshadowchrome");
