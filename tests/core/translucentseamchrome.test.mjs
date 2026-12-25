//==============================================================================
// 비치는 색의 이음매 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/translucentseamchrome.test.mjs)
// - 러스트 판 짝: src/core/graphic.rs 의 gl_tests 안 translucent_seam_ 시험들. (같은 장면, 같은 문턱)
// - 나인 슬라이스: 알파 0.5 의 흰 그림을 늘려 그리면 안쪽 화소가 모두 한 번 섞인 값이다. (조각이 겹치면 이음매 한 줄이 두 번 섞여 밝다)
//   배율이 어중간해도 이음매에 틈(어두운 화소)과 겹침(밝은 화소)이 없다.
//   테두리 배율을 주어도 같고, Sprite 의 테두리는 두께에 배율을 곱한 너비로 그려진다. (내용 크기가 그 합보다 작으면 그리지 않는다)
// - 테두리: 비치는 흰 선으로 사각형, 둥근 사각형, 원, 열린 꺾은선을 그리면 한 번 섞인 값보다 밝은 화소가 없다.
//   90 도 넘게 꺾인 선, 깎아 이은 선(miterLimit 10 넘음), 굵기에 견줘 선분이 짧은 선도 같고, 칠한 넓이가 크롬 Canvas2D 의 같은 선(lineJoin miter)과 1.5% 안에서 같다.
//   UILineChart 의 그리는 사각형은 많이 꺾인 봉우리의 뾰족한 끝까지 덮는다.
// - 둥근 모서리: 반지름 150 의 둥근 판(원)의 채운 넓이가 이상적인 원의 넓이와 0.15% 안에서 같다. (모서리마다 8 조각이면 0.64% 작다)
// - 작은 둥근 모서리(반지름 30)는 분할 수가 8 그대로라 점이 전과 같다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>translucentseam</title><style>body{margin:0;background:#000}canvas{width:100vw;height:100vh;display:block}</style>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let result = null;
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 400, height: 320, deviceScaleFactor: 1 });
	await gotoPage(page, `http://127.0.0.1:${port}/`);
	result = await page.evaluate(async () => {
		const { Engine, EngineConfiguration, Pivot, Rect, Scene, Sprite, UILineChart, Vector2, WorldNode } = await import("/import.js");
		let frame = 0;
		let drawPhase = null;
		class MainScene extends Scene {
			draw(graphic) {
				super.draw(graphic);
				frame += 1;
				graphic.flushBatch();
				const clearContext = graphic.getWebGL2RenderingContext();
				clearContext.clearColor(0, 0, 0, 1);
				clearContext.clear(clearContext.COLOR_BUFFER_BIT);
				if (drawPhase !== null) {
					graphic.pushState();
					drawPhase(graphic);
					graphic.popState();
				}
			}
		}
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.referenceResolutionSize = Vector2.create(400, 320);
		engineConfiguration.preserveDrawingBuffer = true;
		const engine = new Engine(engineConfiguration);
		engine.run(new MainScene());
		const waitFrames = async (count) => {
			const target = frame + count;
			while (frame < target) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
			}
		};
		await waitFrames(3);
		const graphic = engine.getGraphic();
		const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
		const width = webGL2RenderingContext.drawingBufferWidth;
		const height = webGL2RenderingContext.drawingBufferHeight;
		const capture = async (draw) => {
			drawPhase = draw;
			await waitFrames(2);
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			const values = new Uint8Array(width * height);
			for (let row = 0; row < height; ++row) {
				for (let column = 0; column < width; ++column) {
					values[row * width + column] = pixels[((height - 1 - row) * width + column) * 4];
				}
			}
			return values;
		};
		const readMaximum = (values) => values.reduce((maximum, value) => Math.max(maximum, value), 0);
		const sourceCanvas = document.createElement("canvas");
		sourceCanvas.width = 60;
		sourceCanvas.height = 60;
		const sourceContext = sourceCanvas.getContext("2d");
		sourceContext.fillStyle = "rgba(255, 255, 255, 0.5)";
		sourceContext.fillRect(0, 0, 60, 60);
		const outcome = { width: width, height: height, nineSliceList: [], scaledNineSliceList: [], strokeTable: {} };
		// 나인 슬라이스. (배율 1 과 어중간한 배율, 안쪽 화소의 가장 작은 값과 가장 큰 값)
		for (const [scale, nineSlice] of [[1, Rect.create(20, 20, 20, 20)], [1.37, Rect.create(20, 20, 20, 20)], [0.83, Rect.create(12, 7, 9, 15)], [1, Rect.create(20, 0, 20, 0)], [1.37, Rect.create(0, 20, 0, 20)], [1, Rect.create(0, 0, 20, 20)]]) {
			const values = await capture((target) => {
				target.scale(scale, scale);
				target.drawImageWithNineSlice(sourceCanvas, Vector2.create(20, 20), Vector2.create(200, 120), nineSlice);
			});
			let minimum = 255;
			let maximum = 0;
			for (let row = Math.ceil(20 * scale) + 1; row < Math.floor(140 * scale) - 1; ++row) {
				for (let column = Math.ceil(20 * scale) + 1; column < Math.floor(220 * scale) - 1; ++column) {
					const value = values[row * width + column];
					minimum = Math.min(minimum, value);
					maximum = Math.max(maximum, value);
				}
			}
			outcome.nineSliceList.push([minimum, maximum]);
		}
		// 테두리 배율을 준 나인 슬라이스. (화면 배율과 테두리 배율이 모두 어중간해도 이음매가 없다)
		for (const [scale, nineSliceScale] of [[1, 0.5], [1, 0.37], [1.37, 0.61], [0.83, 1.73], [1, 0]]) {
			const values = await capture((target) => {
				target.scale(scale, scale);
				target.drawImageWithImageRectAndNineSliceScale(sourceCanvas, Vector2.create(20, 20), Vector2.create(200, 120), null, Rect.create(20, 17, 13, 20), nineSliceScale);
			});
			let minimum = 255;
			let maximum = 0;
			for (let row = Math.ceil(20 * scale) + 1; row < Math.floor(140 * scale) - 1; ++row) {
				for (let column = Math.ceil(20 * scale) + 1; column < Math.floor(220 * scale) - 1; ++column) {
					const value = values[row * width + column];
					minimum = Math.min(minimum, value);
					maximum = Math.max(maximum, value);
				}
			}
			outcome.scaledNineSliceList.push([minimum, maximum]);
		}
		// Sprite 의 테두리 배율. (두께 20 의 테두리 안에 너비 10 의 흰 줄이 있는 그림, 화면의 흰 줄 너비가 10 에 배율을 곱한 값이다)
		const borderCanvas = document.createElement("canvas");
		borderCanvas.width = 60;
		borderCanvas.height = 60;
		const borderContext = borderCanvas.getContext("2d");
		borderContext.fillStyle = "#000000";
		borderContext.fillRect(0, 0, 60, 60);
		borderContext.fillStyle = "#ffffff";
		borderContext.fillRect(0, 0, 10, 60);
		const readBorderWidth = async (contentWidth, nineSliceScale) => {
			const panelNode = new WorldNode();
			panelNode.setPivot(Pivot.topLeft);
			panelNode.setContentSize(Vector2.create(contentWidth, 120));
			const sprite = panelNode.addComponent(Sprite);
			sprite.setImage(borderCanvas);
			sprite.setSpriteDrawMode("sliced");
			sprite.setNineSlice(Rect.create(20, 20, 20, 20));
			if (nineSliceScale !== null) {
				sprite.setNineSliceScale(nineSliceScale);
			}
			const values = await capture((target) => {
				target.translate(20, 20);
				sprite.draw(target);
			});
			return values.subarray(80 * width, 81 * width).reduce((sum, value) => sum + value / 255, 0);
		};
		outcome.spriteBorderWidthList = [await readBorderWidth(200, null), await readBorderWidth(200, 0.5), await readBorderWidth(200, 2), await readBorderWidth(30, 1), await readBorderWidth(30, 0.5)];
		// 비치는 선. (화면에서 가장 밝은 값)
		const strokeTable = {
			"곧은 선": (target) => target.drawLine([Vector2.create(20, 40), Vector2.create(300, 40)], 8),
			"사각형": (target) => target.drawStrokeRect(Rect.create(30, 30, 200, 120), 8),
			"둥근 사각형": (target) => target.drawStrokeRoundRect(Rect.create(30.5, 30.5, 299, 239), 60, 3),
			"작은 둥근 사각형": (target) => target.drawStrokeRoundRect(Rect.create(30.5, 30.5, 99, 59), 12, 1),
			"알약": (target) => target.drawStrokeRoundRect(Rect.create(30, 30, 240, 76), 38, 2),
			"원": (target) => target.drawStrokeCircle(Vector2.create(180, 150), 100, 5),
			"꺾은선": (target) => target.drawLine([Vector2.create(40, 200), Vector2.create(120, 200), Vector2.create(180, 120), Vector2.create(180, 40), Vector2.create(300, 40)], 10),
		};
		for (const [name, draw] of Object.entries(strokeTable)) {
			const values = await capture((target) => {
				target.setStrokeColor("rgba(255, 255, 255, 0.5)");
				draw(target);
			});
			outcome.strokeTable[name] = { maximum: readMaximum(values), count: values.reduce((count, value) => count + (value > 0 ? 1 : 0), 0) };
		}
		// 많이 꺾이거나 선분이 짧은 비치는 선. (엔진과 크롬 Canvas2D 의 칠한 넓이, 한 번 섞인 값 128 이 화소 하나)
		const referenceCanvas = document.createElement("canvas");
		referenceCanvas.width = width;
		referenceCanvas.height = height;
		const referenceContext = referenceCanvas.getContext("2d", { willReadFrequently: true });
		const starPositions = Array.from({ length: 10 }, (_, index) => Vector2.create(200 + Math.cos(index / 5 * Math.PI) * (index % 2 === 0 ? 130 : 50), 160 + Math.sin(index / 5 * Math.PI) * (index % 2 === 0 ? 130 : 50)));
		const chartPositions = Array.from({ length: 24 }, (_, index) => Vector2.create(20 + index * 15, 40 + index * 37 % 41 * 6));
		const toPositions = (pointList) => pointList.map(([x, y]) => Vector2.create(x, y));
		const sharpTable = {
			"뾰족한 꺾은선": [toPositions([[40, 280], [120, 60], [160, 280], [240, 60], [262, 280], [300, 60], [308, 280]]), 10, false],
			"깎아 이은 선": [toPositions([[40, 40], [340, 60], [40, 80]]), 10, false],
			"별": [starPositions, 12, true],
			"차트": [chartPositions, 3, false],
			"긴 선 사이의 짧은 선": [toPositions([[40, 40], [140, 40], [146, 44], [148, 52], [148, 200], [154, 206], [300, 240]]), 20, false],
			"굵기가 변보다 큰 사각형": [toPositions([[100, 100], [160, 100], [160, 116], [100, 116]]), 28, true],
			"굵기가 반지름보다 큰 원": [Array.from({ length: 24 }, (_, index) => Vector2.create(200 + Math.cos(index / 12 * Math.PI) * 10, 160 + Math.sin(index / 12 * Math.PI) * 10)), 30, true],
		};
		outcome.sharpTable = {};
		for (const [name, [positions, size, isClosed]] of Object.entries(sharpTable)) {
			const values = await capture((target) => {
				target.setStrokeColor("rgba(255, 255, 255, 0.5)");
				if (isClosed) {
					target.drawLineLoop(positions, size);
				}
				else {
					target.drawLine(positions, size);
				}
			});
			referenceContext.fillStyle = "#000000";
			referenceContext.fillRect(0, 0, width, height);
			referenceContext.strokeStyle = "rgba(255, 255, 255, 0.5)";
			referenceContext.lineWidth = size;
			referenceContext.beginPath();
			for (const position of positions) {
				referenceContext.lineTo(position.x, position.y);
			}
			if (isClosed) {
				referenceContext.closePath();
			}
			referenceContext.stroke();
			const referencePixels = referenceContext.getImageData(0, 0, width, height).data;
			let referenceSum = 0;
			for (let offset = 0; offset < referencePixels.length; offset += 4) {
				referenceSum += referencePixels[offset];
			}
			outcome.sharpTable[name] = { maximum: readMaximum(values), area: values.reduce((sum, value) => sum + value, 0) / 128, referenceArea: referenceSum / 128 };
		}
		// 큰 둥근 모서리의 채운 넓이. (안티에일리어싱의 덮인 몫까지 더한다)
		const circleValues = await capture((target) => {
			target.setFillColor("#ffffff");
			target.drawRoundRect(Rect.create(50, 10, 300, 300), 150);
		});
		outcome.circleArea = circleValues.reduce((sum, value) => sum + value / 255, 0);
		// 점을 적는 것과 그리는 것을 따로 부르기. (점 수를 주지 않으면 마지막으로 적은 수)
		const splitValues = await capture((target) => {
			target.setFillColor("#ffffff");
			target.writeRoundRectPositionData(Rect.create(50, 10, 300, 300), 150);
			target.drawRoundRectPositionData(target.getFillColor());
		});
		outcome.splitDifferentCount = splitValues.reduce((count, value, index) => count + (value !== circleValues[index] ? 1 : 0), 0);
		// 선 차트의 그리는 사각형. (범위를 정하면 봉우리의 뾰족한 끝까지, 스스로 잡으면 선 두께의 5 배까지)
		outcome.chartRectList = [];
		for (const isRangeFixed of [true, false]) {
			const chartNode = new WorldNode();
			chartNode.setContentSize(Vector2.create(160, 60));
			const lineChart = chartNode.addComponent(UILineChart);
			lineChart.setMaxSampleCount(5);
			lineChart.setLineWidth(4);
			if (isRangeFixed) {
				lineChart.setValueRange(0, 1);
			}
			lineChart.setValueList([0.1, 3, 0.2, 0.3, 0.4]);
			const chartRect = Rect.zero();
			lineChart.calculateDrawnRect(chartRect);
			outcome.chartRectList.push([chartRect.position.x, chartRect.position.y, chartRect.size.x, chartRect.size.y]);
		}
		outcome.smallPositionCount = graphic.buildRoundRectPositions(Rect.create(0, 0, 100, 100), 30).length;
		outcome.error = webGL2RenderingContext.getError();
		return outcome;
	});
}
finally {
	await browser.close();
	server.close();
}
console.log("translucentseamchrome " + JSON.stringify(result));
checkEqual(result.error, 0, "GL 오류 없음");
for (const [index, [minimum, maximum]] of result.nineSliceList.entries()) {
	check(minimum >= 127 && maximum <= 129, "나인 슬라이스 " + index + " 안쪽이 한 번 섞인 값: " + minimum + " ~ " + maximum);
}
for (const [index, [minimum, maximum]] of result.scaledNineSliceList.entries()) {
	check(minimum >= 127 && maximum <= 129, "테두리 배율을 준 나인 슬라이스 " + index + " 안쪽이 한 번 섞인 값: " + minimum + " ~ " + maximum);
}
// 배율 없음 10, 0.5 는 5, 2 는 20 픽셀. 너비 30 의 판은 배율 1 이면 두께의 합 40 보다 작아 그리지 않고 0.5 면 그린다.
for (const [index, expectedWidth] of [10, 5, 20, 0, 5].entries()) {
	const borderWidth = result.spriteBorderWidthList[index];
	check(Math.abs(borderWidth - expectedWidth) <= 0.25, "Sprite 테두리 너비 " + index + ": " + borderWidth + " / " + expectedWidth);
}
for (const [name, stroke] of Object.entries(result.strokeTable)) {
	check(stroke.count > 100, name + " 이 그려짐: " + stroke.count);
	check(stroke.maximum <= 129, name + " 에 두 번 섞인 화소가 없음: " + stroke.maximum);
}
for (const [name, sharp] of Object.entries(result.sharpTable)) {
	check(sharp.maximum <= 129, name + " 에 두 번 섞인 화소가 없음: " + sharp.maximum);
	check(Math.abs(sharp.area - sharp.referenceArea) / sharp.referenceArea < 0.015, name + " 의 넓이가 Canvas2D 와 같음: " + sharp.area + " / " + sharp.referenceArea);
}
const idealArea = Math.PI * 150 * 150;
check(Math.abs(result.circleArea - idealArea) / idealArea < 0.0015, "큰 둥근 판의 넓이가 원과 같음: " + result.circleArea + " / " + idealArea);
for (const [index, expectedRect] of [[-5, -123.224, 170, 188.224], [-21, -21, 202, 102]].entries()) {
	check(expectedRect.every((value, valueIndex) => Math.abs(value - result.chartRectList[index][valueIndex]) < 0.001), "선 차트의 그리는 사각형 " + index + ": " + result.chartRectList[index].join(", "));
}
checkEqual(result.splitDifferentCount, 0, "점 수를 주지 않은 drawRoundRectPositionData 가 drawRoundRect 와 같음");
checkEqual(result.smallPositionCount, 36, "공개 함수 buildRoundRectPositions 의 점 수는 그대로");
finish("translucentseamchrome");
