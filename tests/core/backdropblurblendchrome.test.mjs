//==============================================================================
// UI 뒤 흐림 섞기 모드 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/backdropblurblendchrome.test.mjs)
// - 러스트 판 짝: src/core/graphic.rs 의 gl_tests::backdrop_blur_keeps_uncovered_corner_in_blend_modes. (같은 장면, SCREEN_DUMP_DIRECTORY 로 남긴 화소를 견준다)
// - 줄무늬 바탕 위에 둥근 흐린 판 셋(줄이는 판, 줄이지 않는 판, 돌린 판)을 Graphic.drawBackdropBlur 로 섞기 모드마다 깔고,
//   둥근 꼴에서 1 화소 넘게 떨어진 영역 귀퉁이 화소가 판 없는 화면과 바이트까지 같은지 본다.
// - 섞기 모드 다섯(source-in, destination-in, copy, source-out, destination-atop)은 그림이 덮은 자리만 바꾼다. 둥근 판의 가리기 덮임이 0 인 화소는 덮은 자리가 아니다.
//   (옮기기 전 UIView 의 영역 합성도 둥근 꼴 밖을 그대로 두었다)
// - 판 안은 source-over, source-in, copy, source-out 에서 판 없는 화면과 달라야 한다. (흐린 그림이 실제로 깔린다)
// - 크롬 경로는 CHROME_PATH 로 바꿀 수 있다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 화면 크기. (기준 해상도, 화소 비율 1)
const WIDTH = 320;
const HEIGHT = 200;
// 바탕 무늬. (사각형 [왼쪽, 위, 폭, 높이], 색 [빨강, 초록, 파랑])
const PATTERN_LIST = [{ rect: [0, 0, WIDTH, HEIGHT], color: [240, 240, 240] }];
for (let stripeX = 0; stripeX < WIDTH; stripeX += 16) {
	PATTERN_LIST.push({ rect: [stripeX, 0, 8, HEIGHT], color: [40, 90, 200] });
}
for (let bandY = 10; bandY < HEIGHT; bandY += 36) {
	PATTERN_LIST.push({ rect: [0, bandY, WIDTH, 10], color: [230, 60, 40] });
}
// 둥근 흐린 판. (가운데, 크기, 돌림 라디안, 모서리 반지름, 시그마, 시그마 8 은 줄이고 3 은 줄이지 않는다)
const PANEL_LIST = [
	{ center: [80, 60], size: [120, 80], angle: 0, roundSize: 24, sigma: 8 },
	{ center: [230, 55], size: [120, 70], angle: 0, roundSize: 16, sigma: 3 },
	{ center: [160, 150], size: [140, 60], angle: 0.3, roundSize: 20, sigma: 6 },
];
// 섞기 모드. (none 은 판 없는 화면)
const BLEND_MODE_LIST = ["none", "source-over", "source-in", "destination-in", "copy", "source-out", "destination-atop"];
// 판 안이 바탕과 달라지는 모드. (불투명 바탕에서 destination-in 과 destination-atop 은 바탕을 그대로 남긴다)
const CHANGING_BLEND_MODE_LIST = ["source-over", "source-in", "copy", "source-out"];

const ENGINE_PAGE_SOURCE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}canvas{position:absolute;left:0;top:0;width:${WIDTH}px;height:${HEIGHT}px}</style><canvas id="mainCanvas"></canvas>
<script type="module">
const { Engine, EngineConfiguration, Scene, Vector2, Rect, ViewScaleMode } = await import("/import.js");
const PATTERN_LIST = ${JSON.stringify(PATTERN_LIST)};
const PANEL_LIST = ${JSON.stringify(PANEL_LIST)};
const blendMode = new URLSearchParams(location.search).get("blendMode") ?? "none";
const CAPTURE_DRAWN_FRAME_COUNT = 5;
let drawnFrameCount = 0;
class BlendScene extends Scene {
	draw(graphic) {
		drawnFrameCount += 1;
		if (drawnFrameCount === CAPTURE_DRAWN_FRAME_COUNT) {
			window.capturePromise = engine.requestFrameCapture(engine.getFrameNumber());
		}
		super.draw(graphic);
		for (const pattern of PATTERN_LIST) {
			graphic.setFillColor("rgb(" + pattern.color.join(",") + ")");
			graphic.drawRect(Rect.create(pattern.rect[0], pattern.rect[1], pattern.rect[2], pattern.rect[3]));
		}
		if (blendMode !== "none") {
			graphic.setBlendMode(blendMode);
			for (const panel of PANEL_LIST) {
				graphic.pushState();
				graphic.translate(panel.center[0], panel.center[1]);
				graphic.rotate(panel.angle);
				graphic.drawBackdropBlur(Rect.create(-panel.size[0] / 2, -panel.size[1] / 2, panel.size[0], panel.size[1]), panel.roundSize, panel.sigma);
				graphic.popState();
			}
			graphic.setBlendMode("source-over");
		}
	}
}
const engineConfiguration = new EngineConfiguration();
engineConfiguration.canvasId = "mainCanvas";
engineConfiguration.referenceResolutionSize = Vector2.create(${WIDTH}, ${HEIGHT});
const engine = new Engine(engineConfiguration);
engine.getViewManager().setViewScaleMode(ViewScaleMode.stretchShort);
engine.run(new BlendScene());
</script>`;

//==============================================================================
// 화소 가운데가 판의 둥근 꼴에서 떨어진 거리. (돌린 판은 판 좌표로 되돌려 잰다, 밖이 양수, 화소 비율 1 이라 화소 단위)
//==============================================================================
function measurePanelDistance(panel, pointX, pointY) {
	const offsetX = pointX - panel.center[0];
	const offsetY = pointY - panel.center[1];
	const cosine = Math.cos(panel.angle);
	const sine = Math.sin(panel.angle);
	const localX = cosine * offsetX + sine * offsetY;
	const localY = -sine * offsetX + cosine * offsetY;
	const radius = Math.min(panel.roundSize, panel.size[0] / 2, panel.size[1] / 2);
	const cornerX = Math.abs(localX) - (panel.size[0] / 2 - radius);
	const cornerY = Math.abs(localY) - (panel.size[1] / 2 - radius);
	return Math.hypot(Math.max(cornerX, 0), Math.max(cornerY, 0)) + Math.min(Math.max(cornerX, cornerY), 0) - radius;
}

//==============================================================================
// 판의 화면 경계 상자. (네 귀퉁이를 돌려 화소 경계로 넓힌 것, drawBackdropBlur 가 떠 오는 영역)
//==============================================================================
function measurePanelRegion(panel) {
	const cosine = Math.cos(panel.angle);
	const sine = Math.sin(panel.angle);
	const halfWidth = panel.size[0] / 2;
	const halfHeight = panel.size[1] / 2;
	const extentX = Math.abs(cosine) * halfWidth + Math.abs(sine) * halfHeight;
	const extentY = Math.abs(sine) * halfWidth + Math.abs(cosine) * halfHeight;
	return [Math.floor(panel.center[0] - extentX), Math.floor(panel.center[1] - extentY), Math.ceil(panel.center[0] + extentX), Math.ceil(panel.center[1] + extentY)];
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
// 엔진 화면 찍기.
//==============================================================================
async function captureEngineScreen(blendMode) {
	const enginePage = await browser.newPage();
	await enginePage.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
	const errorList = [];
	enginePage.on("pageerror", (error) => errorList.push(error.message));
	enginePage.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warning") {
			errorList.push(message.text());
		}
	});
	await gotoPage(enginePage, "http://127.0.0.1:" + port + "/?blendMode=" + blendMode);
	await enginePage.waitForFunction(() => window.capturePromise !== undefined);
	const engineDataUrl = await enginePage.evaluate(() => window.capturePromise);
	const engineResult = await enginePage.evaluate(decodeImageInPage, engineDataUrl);
	await enginePage.close();
	checkEqual(errorList.join("\n"), "", "엔진 장면 오류 (" + blendMode + ")");
	checkEqual(engineResult.width, WIDTH, "엔진 화면 폭 (" + blendMode + ")");
	return engineResult;
}

try {
	const resultTable = new Map();
	for (const blendMode of BLEND_MODE_LIST) {
		const result = await captureEngineScreen(blendMode);
		resultTable.set(blendMode, result);
		if (process.env.SCREEN_DUMP_DIRECTORY) {
			fs.writeFileSync(path.join(process.env.SCREEN_DUMP_DIRECTORY, "backdropblurblend_" + blendMode + ".rgba"), Buffer.from(result.pixels));
		}
	}
	const noneResult = resultTable.get("none");
	for (const blendMode of BLEND_MODE_LIST.slice(1)) {
		const result = resultTable.get(blendMode);
		for (let panelIndex = 0; panelIndex < PANEL_LIST.length; ++panelIndex) {
			const panel = PANEL_LIST[panelIndex];
			const [regionLeftX, regionTopY, regionRightX, regionBottomY] = measurePanelRegion(panel);
			let cornerPixelCount = 0;
			let cornerDifferentCount = 0;
			let insideDifferentCount = 0;
			for (let pixelY = regionTopY; pixelY < regionBottomY; ++pixelY) {
				for (let pixelX = regionLeftX; pixelX < regionRightX; ++pixelX) {
					const distance = measurePanelDistance(panel, pixelX + 0.5, pixelY + 0.5);
					const pixelOffset = (pixelY * WIDTH + pixelX) * 4;
					let isDifferent = false;
					for (let channelIndex = 0; channelIndex < 4; ++channelIndex) {
						if (result.pixels[pixelOffset + channelIndex] !== noneResult.pixels[pixelOffset + channelIndex]) {
							isDifferent = true;
						}
					}
					if (distance > 1) {
						cornerPixelCount += 1;
						cornerDifferentCount += isDifferent ? 1 : 0;
					}
					else if (distance < -2) {
						insideDifferentCount += isDifferent ? 1 : 0;
					}
				}
			}
			const label = `${blendMode} 판 ${panelIndex}`;
			console.log(`${label}: 귀퉁이 화소 ${cornerPixelCount}, 바뀐 귀퉁이 ${cornerDifferentCount}, 바뀐 안쪽 ${insideDifferentCount}`);
			check(cornerPixelCount > 100, `${label} 귀퉁이 화소 수 (${cornerPixelCount})`);
			checkEqual(cornerDifferentCount, 0, `${label} 둥근 꼴 밖의 영역 귀퉁이는 판 없는 화면과 같다`);
			if (CHANGING_BLEND_MODE_LIST.includes(blendMode)) {
				check(insideDifferentCount > 500, `${label} 판 안은 흐린 그림이 깔려 바뀐다 (${insideDifferentCount})`);
			}
		}
	}
}
finally {
	await browser.close();
	server.close();
}
finish("backdropblurblendchrome");
