//==============================================================================
// Paint 선형 그러데이션 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/paintgradientchrome.test.mjs)
// - 러스트 판 짝: src/core/graphic.rs 의 gl_tests::linear_gradient_matches_canvas_interpolation. (같은 판, 같은 셈의 기대 색)
// - 둥근 판 넷(두 색 위에서 아래로, 반투명 세 색 30 도, 가운데에서 끊어지는 각진 판 90 도, 멈춤이 0.2 와 0.8 인 225 도)을 Paint 로 그려
//   크롬 Canvas2D 의 createLinearGradient 와 roundRect 로 같은 판을 칠한 것과 화소를 견준다. 그러데이션 선은 CSS 처럼 사각형 가운데를 지나고
//   길이는 |폭 x sin| + |높이 x cos| 다. 판 테두리에서 2 화소 안쪽의 화소만 견준다. (엔진 판은 모서리를 선분 여덟으로 그리고 앤티에일리어싱이 없다)
// - 엔진 화소는 Canvas2D 명세의 셈(멈춤 사이를 알파를 곱하지 않고 곧게 섞어 바탕 위에 얹기)으로 구한 기대 색과도 견준다.
// - 같은 판을 단색으로 칠한 장면과 드로 콜 수가 같은지 본다. (그러데이션도 스프라이트 묶음에 이어 쌓인다)
// - SCREEN_DUMP_PATH 를 주면 엔진 화소를 .rgba 로 남긴다. (러스트 판 시험이 남긴 것과 견주기)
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
// 바탕색.
const BACKGROUND_COLOR = [48, 64, 80];
// 판 넷. (사각형, 모서리 반지름, 각도, [자리, 빨강, 초록, 파랑, 알파] 멈춤)
const CASE_LIST = [
	{ rect: [10, 10, 140, 80], roundSize: 16, angle: 180, stops: [[0, 255, 51, 102, 1], [1, 51, 102, 255, 1]] },
	{ rect: [170, 10, 140, 80], roundSize: 20, angle: 30, stops: [[0, 255, 255, 0, 1], [0.4, 0, 200, 255, 0.3], [1, 255, 0, 128, 0.9]] },
	{ rect: [10, 110, 140, 80], roundSize: 0, angle: 90, stops: [[0, 0, 0, 0, 1], [0.5, 255, 255, 255, 1], [0.5, 255, 0, 0, 1], [1, 0, 255, 0, 1]] },
	{ rect: [170, 110, 140, 80], roundSize: 10, angle: 225, stops: [[0.2, 255, 255, 255, 1], [0.8, 32, 32, 32, 1]] },
];

const PAGE_SOURCE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}canvas{position:absolute;left:0;top:0;width:${WIDTH}px;height:${HEIGHT}px}</style><canvas id="mainCanvas"></canvas>
<script type="module">
const { Engine, EngineConfiguration, Scene, WorldNode, Vector2, Color, Pivot, Paint, LinearGradient, ViewScaleMode } = await import("/import.js");
const CASE_LIST = ${JSON.stringify(CASE_LIST)};
const isSolid = new URLSearchParams(location.search).get("solid") === "1";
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
class GradientScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();
		root.setContentSize(Vector2.create(${WIDTH}, ${HEIGHT}));
		const backgroundNode = createBoxNode(root, 0, 0, ${WIDTH}, ${HEIGHT});
		const backgroundPaint = backgroundNode.addComponent(Paint);
		backgroundPaint.setColor(Color.createFromBytes(${BACKGROUND_COLOR.join(", ")}, 255));
		for (const caseData of CASE_LIST) {
			const node = createBoxNode(root, caseData.rect[0], caseData.rect[1], caseData.rect[2], caseData.rect[3]);
			const paint = node.addComponent(Paint);
			paint.setRoundSize(caseData.roundSize);
			if (isSolid) {
				paint.setColor("#808080");
				continue;
			}
			const linearGradient = new LinearGradient();
			linearGradient.setAngle(caseData.angle);
			for (const stop of caseData.stops) {
				linearGradient.addColorStop(stop[0], new Color(stop[1] / 255, stop[2] / 255, stop[3] / 255, stop[4]));
			}
			paint.setLinearGradient(linearGradient);
		}
	}
	draw(graphic) {
		drawnFrameCount += 1;
		if (drawnFrameCount === CAPTURE_DRAWN_FRAME_COUNT) {
			window.capturePromise = engine.requestFrameCapture(engine.getFrameNumber());
		}
		super.draw(graphic);
		window.drawCallCountList.push(graphic.getLastFrameDrawCallCount());
	}
}
window.drawCallCountList = [];
const engineConfiguration = new EngineConfiguration();
engineConfiguration.canvasId = "mainCanvas";
engineConfiguration.referenceResolutionSize = Vector2.create(${WIDTH}, ${HEIGHT});
const engine = new Engine(engineConfiguration);
engine.getViewManager().setViewScaleMode(ViewScaleMode.stretchShort);
engine.run(new GradientScene());
</script>`;

//==============================================================================
// 크롬 Canvas2D 로 같은 판을 칠한 화소. (페이지 안에서 돈다)
//==============================================================================
function renderReferenceInPage(caseList, width, height, backgroundColor) {
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("2d");
	context.fillStyle = "rgb(" + backgroundColor.join(",") + ")";
	context.fillRect(0, 0, width, height);
	for (const caseData of caseList) {
		const [left, top, rectWidth, rectHeight] = caseData.rect;
		const normalizedAngle = ((caseData.angle % 360) + 360) % 360;
		const radian = normalizedAngle * Math.PI / 180;
		const directionX = Math.sin(radian);
		const directionY = -Math.cos(radian);
		const gradientLength = Math.abs(rectWidth * directionX) + Math.abs(rectHeight * directionY);
		const centerX = left + rectWidth / 2;
		const centerY = top + rectHeight / 2;
		const gradient = context.createLinearGradient(centerX - directionX * gradientLength / 2, centerY - directionY * gradientLength / 2, centerX + directionX * gradientLength / 2, centerY + directionY * gradientLength / 2);
		for (const stop of caseData.stops) {
			gradient.addColorStop(stop[0], "rgba(" + stop[1] + "," + stop[2] + "," + stop[3] + "," + stop[4] + ")");
		}
		context.fillStyle = gradient;
		context.beginPath();
		context.roundRect(left, top, rectWidth, rectHeight, caseData.roundSize);
		context.fill();
	}
	return Array.from(context.getImageData(0, 0, width, height).data);
}

//==============================================================================
// 화소 가운데가 판 테두리에서 안쪽으로 떨어진 거리. (둥근 사각형의 부호 거리, 안쪽이 양수)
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
// Canvas2D 명세 셈의 기대 색. (멈춤 사이를 알파를 곱하지 않고 곧게 섞어 바탕 위에 얹는다, 0 ~ 255)
//==============================================================================
function readExpectedColor(caseData, pointX, pointY) {
	const [left, top, rectWidth, rectHeight] = caseData.rect;
	const normalizedAngle = ((caseData.angle % 360) + 360) % 360;
	const radian = normalizedAngle * Math.PI / 180;
	const directionX = Math.sin(radian);
	const directionY = -Math.cos(radian);
	const gradientLength = Math.abs(rectWidth * directionX) + Math.abs(rectHeight * directionY);
	const offset = ((pointX - (left + rectWidth / 2)) * directionX + (pointY - (top + rectHeight / 2)) * directionY) / gradientLength + 0.5;
	const stopList = caseData.stops;
	let upperIndex = 0;
	while (upperIndex < stopList.length && stopList[upperIndex][0] <= offset) {
		upperIndex += 1;
	}
	let color = null;
	if (upperIndex === 0) {
		color = stopList[0].slice(1);
	}
	else if (upperIndex === stopList.length) {
		color = stopList[stopList.length - 1].slice(1);
	}
	else {
		const lowerStop = stopList[upperIndex - 1];
		const upperStop = stopList[upperIndex];
		const ratio = (offset - lowerStop[0]) / (upperStop[0] - lowerStop[0]);
		color = [1, 2, 3, 4].map((index) => lowerStop[index] * (1 - ratio) + upperStop[index] * ratio);
	}
	const alpha = color[3];
	return [0, 1, 2].map((index) => color[index] * alpha + BACKGROUND_COLOR[index] * (1 - alpha));
}

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end(PAGE_SOURCE);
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

// 한 장면의 엔진 화소, 크롬 Canvas2D 화소, 드로 콜 수.
async function renderScene(solidFlag) {
	const page = await browser.newPage();
	await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
	const errorList = [];
	page.on("pageerror", (error) => errorList.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warning") {
			errorList.push(message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/?solid=" + solidFlag);
	await page.waitForFunction(() => window.capturePromise !== undefined);
	const dataUrl = await page.evaluate(() => window.capturePromise);
	const pixelResult = await page.evaluate(async (imageUrl) => {
		const image = new Image();
		image.src = imageUrl;
		await image.decode();
		const canvas = new OffscreenCanvas(image.width, image.height);
		const context = canvas.getContext("2d");
		context.drawImage(image, 0, 0);
		return { width: image.width, height: image.height, pixels: Array.from(context.getImageData(0, 0, image.width, image.height).data) };
	}, dataUrl);
	const referencePixels = await page.evaluate(renderReferenceInPage, CASE_LIST, WIDTH, HEIGHT, BACKGROUND_COLOR);
	const drawCallCountList = await page.evaluate(() => window.drawCallCountList);
	await page.close();
	return { ...pixelResult, referencePixels, drawCallCountList, errorList };
}

try {
	const gradientResult = await renderScene("0");
	const solidResult = await renderScene("1");
	checkEqual(gradientResult.errorList.join("\n"), "", "그러데이션 장면 오류");
	checkEqual(solidResult.errorList.join("\n"), "", "단색 장면 오류");
	checkEqual(gradientResult.width, WIDTH, "화면 폭");
	checkEqual(gradientResult.height, HEIGHT, "화면 높이");
	if (process.env.SCREEN_DUMP_PATH) {
		fs.writeFileSync(process.env.SCREEN_DUMP_PATH, Buffer.from(gradientResult.pixels));
	}

	// 판마다 테두리에서 2 화소 안쪽의 화소를 크롬과 기대 색에 견준다.
	let comparedPixelCount = 0;
	let maximumChromeDifference = 0;
	let maximumExpectedDifference = 0;
	let chromeDifferenceSum = 0;
	for (const caseData of CASE_LIST) {
		const [left, top, rectWidth, rectHeight] = caseData.rect;
		for (let pixelY = top; pixelY < top + rectHeight; ++pixelY) {
			for (let pixelX = left; pixelX < left + rectWidth; ++pixelX) {
				const centerX = pixelX + 0.5;
				const centerY = pixelY + 0.5;
				if (readInsideDistance(caseData, centerX, centerY) < 2) {
					continue;
				}
				const pixelOffset = (pixelY * WIDTH + pixelX) * 4;
				const expectedColor = readExpectedColor(caseData, centerX, centerY);
				for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
					const enginePixel = gradientResult.pixels[pixelOffset + channelIndex];
					const chromeDifference = Math.abs(enginePixel - gradientResult.referencePixels[pixelOffset + channelIndex]);
					maximumChromeDifference = Math.max(maximumChromeDifference, chromeDifference);
					chromeDifferenceSum += chromeDifference;
					maximumExpectedDifference = Math.max(maximumExpectedDifference, Math.abs(enginePixel - expectedColor[channelIndex]));
				}
				comparedPixelCount += 1;
			}
		}
	}
	const meanChromeDifference = chromeDifferenceSum / (comparedPixelCount * 3);
	console.log(`견준 화소 ${comparedPixelCount}, 크롬과 가장 큰 차이 ${maximumChromeDifference}, 평균 ${meanChromeDifference.toFixed(4)}, 기대 색과 가장 큰 차이 ${maximumExpectedDifference.toFixed(3)}`);
	check(comparedPixelCount > 30000, `견준 화소 수 (${comparedPixelCount})`);
	// 엔진은 기대 색을 반올림한 값이다. (꼭짓점 색 보간과 섞기의 float 셈이 반 단계를 넘지 않는다)
	check(maximumExpectedDifference <= 1, `기대 색과의 차이 (${maximumExpectedDifference})`);
	check(maximumChromeDifference <= 1, `크롬 Canvas2D 와의 차이 (${maximumChromeDifference})`);

	// 판 밖(왼쪽 위 둥근 모서리 밖)은 바탕색 그대로다.
	const cornerOffset = (11 * WIDTH + 11) * 4;
	checkEqual(gradientResult.pixels.slice(cornerOffset, cornerOffset + 3).join(","), BACKGROUND_COLOR.join(","), "둥근 모서리 밖");
	// 가운데에서 끊어지는 판: 끊는 자리 바로 왼쪽은 흰색에 가깝고 오른쪽은 빨강이다. (x 79 와 80, 그러데이션 선의 가운데 x 80)
	const leftOfStopOffset = (150 * WIDTH + 79) * 4;
	const rightOfStopOffset = (150 * WIDTH + 80) * 4;
	check(gradientResult.pixels[leftOfStopOffset + 1] >= 250 && gradientResult.pixels[leftOfStopOffset + 2] >= 250, "끊는 자리 왼쪽 " + gradientResult.pixels.slice(leftOfStopOffset, leftOfStopOffset + 3).join(","));
	check(gradientResult.pixels[rightOfStopOffset] >= 250 && gradientResult.pixels[rightOfStopOffset + 1] <= 5, "끊는 자리 오른쪽 " + gradientResult.pixels.slice(rightOfStopOffset, rightOfStopOffset + 3).join(","));

	// 단색 장면과 드로 콜 수가 같다.
	const gradientDrawCallCount = gradientResult.drawCallCountList[gradientResult.drawCallCountList.length - 1];
	const solidDrawCallCount = solidResult.drawCallCountList[solidResult.drawCallCountList.length - 1];
	checkEqual(gradientDrawCallCount, solidDrawCallCount, "단색 장면과 드로 콜 수");
	console.log(`드로 콜: 그러데이션 ${gradientDrawCallCount}, 단색 ${solidDrawCallCount}`);
}
finally {
	await browser.close();
	server.close();
}
finish("paintgradientchrome");
