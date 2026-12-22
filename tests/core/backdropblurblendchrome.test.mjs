//==============================================================================
// UI 뒤 흐림 섞기 모드 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/backdropblurblendchrome.test.mjs)
// - 러스트 판 짝: src/core/graphic.rs 의 gl_tests::backdrop_blur_keeps_uncovered_corner_in_blend_modes. (같은 장면, SCREEN_DUMP_DIRECTORY 로 남긴 화소를 견준다)
// - 줄무늬 바탕 위에 둥근 흐린 판 셋(줄이는 판, 줄이지 않는 판, 돌린 판)을 Graphic.drawBackdropBlur 로, 단색 둥근 네모 둘을 drawRoundRect 로 섞기 모드마다 그리고 견준다.
// - 섞기 모드 다섯(source-in, destination-in, copy, source-out, destination-atop)은 그림이 덮은 자리만 바꾼다. 둥근 판의 가리기 덮임이 0 인 화소는 덮은 자리가 아니다.
//   그래서 둥근 꼴에서 1 화소 넘게 떨어진 영역 귀퉁이 화소는 판 없는 화면과 바이트까지 같다. (옮기기 전 UIView 의 영역 합성도 둥근 꼴 밖을 그대로 두었다)
// - 가장자리 띠와 안쪽은 엔진 둥근 네모(멀티샘플)와 같은 뜻으로 섞인다: 결과 = 그 모드로 섞은 값을 덮임 비율로 바탕과 이은 것.
//   불투명 바탕(바탕 알파 1)과 불투명 그림(원본 알파 1)에서는 source-in, copy 가 source-over 와 같고, destination-in, destination-atop 은 바탕 그대로,
//   source-out 은 바탕 x (1 - 덮임)이다. (화면 캔버스는 알파가 없어 바탕 알파가 늘 1 이고, 찍은 색은 미리 곱한 값이다) 흐린 판의 덮임은 엔진과 같은 해석적 셈(1 - smoothstep(-0.75, 0.75, 거리)), 둥근 네모의 덮임은 source-over 화면에서 거꾸로 읽는다.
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
// 단색 둥근 네모. (drawRoundRect, 가운데, 크기, 돌림 라디안, 모서리 반지름, 색)
const ROUND_RECT_LIST = [
	{ center: [275, 140], size: [60, 50], angle: 0, roundSize: 16, color: [250, 210, 30] },
	{ center: [40, 160], size: [60, 50], angle: 0.4, roundSize: 14, color: [20, 160, 60] },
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
const ROUND_RECT_LIST = ${JSON.stringify(ROUND_RECT_LIST)};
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
			for (const roundRect of ROUND_RECT_LIST) {
				graphic.pushState();
				graphic.translate(roundRect.center[0], roundRect.center[1]);
				graphic.rotate(roundRect.angle);
				graphic.setFillColor("rgb(" + roundRect.color.join(",") + ")");
				graphic.drawRoundRect(Rect.create(-roundRect.size[0] / 2, -roundRect.size[1] / 2, roundRect.size[0], roundRect.size[1]), roundRect.roundSize);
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
	const overResult = resultTable.get("source-over");
	const shapeList = [...PANEL_LIST.map((panel) => ({ ...panel, color: null })), ...ROUND_RECT_LIST];
	for (const blendMode of BLEND_MODE_LIST.slice(1)) {
		const result = resultTable.get(blendMode);
		for (let shapeIndex = 0; shapeIndex < shapeList.length; ++shapeIndex) {
			const shape = shapeList[shapeIndex];
			const [regionLeftX, regionTopY, regionRightX, regionBottomY] = measurePanelRegion(shape);
			let cornerPixelCount = 0;
			let cornerDifferentCount = 0;
			let insideDifferentCount = 0;
			let bandPixelCount = 0;
			let bandMaximumDeviation = 0;
			let maximumDeviation = 0;
			for (let pixelY = regionTopY; pixelY < regionBottomY; ++pixelY) {
				for (let pixelX = regionLeftX; pixelX < regionRightX; ++pixelX) {
					const distance = measurePanelDistance(shape, pixelX + 0.5, pixelY + 0.5);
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
						continue;
					}
					if (distance < -2) {
						insideDifferentCount += isDifferent ? 1 : 0;
					}
					// 이 화소가 덮임 비율로 섞였을 때의 기대 값과의 어긋남.
					let deviation = 0;
					if (blendMode === "source-in" || blendMode === "copy") {
						for (let channelIndex = 0; channelIndex < 4; ++channelIndex) {
							deviation = Math.max(deviation, Math.abs(result.pixels[pixelOffset + channelIndex] - overResult.pixels[pixelOffset + channelIndex]));
						}
					}
					else if (blendMode === "destination-in" || blendMode === "destination-atop") {
						for (let channelIndex = 0; channelIndex < 4; ++channelIndex) {
							deviation = Math.max(deviation, Math.abs(result.pixels[pixelOffset + channelIndex] - noneResult.pixels[pixelOffset + channelIndex]));
						}
					}
					else if (blendMode === "source-out") {
						let coverage = 0;
						if (shape.color === null) {
							const edgeParameter = Math.min(Math.max((distance + 0.75) / 1.5, 0), 1);
							coverage = 1 - edgeParameter * edgeParameter * (3 - 2 * edgeParameter);
						}
						else {
							let bestChannelIndex = 0;
							for (let channelIndex = 1; channelIndex < 3; ++channelIndex) {
								if (Math.abs(shape.color[channelIndex] - noneResult.pixels[pixelOffset + channelIndex]) > Math.abs(shape.color[bestChannelIndex] - noneResult.pixels[pixelOffset + bestChannelIndex])) {
									bestChannelIndex = channelIndex;
								}
							}
							const colorDistance = shape.color[bestChannelIndex] - noneResult.pixels[pixelOffset + bestChannelIndex];
							if (Math.abs(colorDistance) < 60) {
								continue;
							}
							coverage = (overResult.pixels[pixelOffset + bestChannelIndex] - noneResult.pixels[pixelOffset + bestChannelIndex]) / colorDistance;
						}
						for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
							deviation = Math.max(deviation, Math.abs(result.pixels[pixelOffset + channelIndex] - noneResult.pixels[pixelOffset + channelIndex] * (1 - coverage)));
						}
					}
					else {
						continue;
					}
					maximumDeviation = Math.max(maximumDeviation, deviation);
					if (Math.abs(distance) < 0.75) {
						bandPixelCount += 1;
						bandMaximumDeviation = Math.max(bandMaximumDeviation, deviation);
					}
				}
			}
			const label = `${blendMode} ${shape.color === null ? "흐린 판" : "둥근 네모"} ${shapeIndex}`;
			console.log(`${label}: 귀퉁이 화소 ${cornerPixelCount}, 바뀐 귀퉁이 ${cornerDifferentCount}, 바뀐 안쪽 ${insideDifferentCount}, 띠 화소 ${bandPixelCount}, 띠 어긋남 ${bandMaximumDeviation.toFixed(2)}, 전체 어긋남 ${maximumDeviation.toFixed(2)}`);
			check(cornerPixelCount > 50, `${label} 귀퉁이 화소 수 (${cornerPixelCount})`);
			checkEqual(cornerDifferentCount, 0, `${label} 둥근 꼴 밖의 영역 귀퉁이는 판 없는 화면과 같다`);
			if (blendMode !== "source-over") {
				check(bandPixelCount > 50, `${label} 띠 화소 수 (${bandPixelCount})`);
				// 흐린 판의 source-out 띠는 GPU 의 실수 셈 차이로 덮임이 화소 0.01 ~ 0.02 거리만큼 갈린다. (러스트 판과 같은 한도, 맥 인텔 GPU 에서 255 단계 중 1.25)
				check(maximumDeviation <= (blendMode === "source-out" ? (shape.color === null ? 2 : 3) : 1), `${label} 덮임 비율로 바탕과 이은 값과의 어긋남 (${maximumDeviation})`);
			}
			if (CHANGING_BLEND_MODE_LIST.includes(blendMode)) {
				check(insideDifferentCount > 500, `${label} 판 안은 그림이 깔려 바뀐다 (${insideDifferentCount})`);
			}
		}
	}
}
finally {
	await browser.close();
	server.close();
}
finish("backdropblurblendchrome");
