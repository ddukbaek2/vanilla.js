//==============================================================================
// 거리장 글자의 획 굵기(setTextWeight)와 가장자리 부드러움(setTextSoftness)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/textweightchrome.test.mjs)
// - 120 픽셀 굵은 I 의 획을 가로로 훑어 폭을 잰다. 굵기는 글자 크기에 대한 비율만큼 폭을 바꾸고, 부드러움은 폭은 두고 가장자리만 넓힌다.
//   폭이 바뀌는 양은 글꼴에 달리지 않아, 러스트 core::graphic 의 distance_field_text_weight_and_softness_change_edges 와 같은 장면과 같은 기준을 쓴다.
// - 한계를 넘는 값은 칸이 네모로 드러나지 않고 멈추는지, 바깥선이 글자와 같이 밖으로 나가는지, 여러 줄 글의 잉크 양이 굵기를 따르는지 본다.
// - 다시 굽지 않는지, 글자마다 값이 달라도 한 묶음인지, 묶지 않고 그리기와 셰이더 섞기에서도 같은지, 구운 글자는 그대로인지 본다.
// - 컴포넌트의 값이 그 글자에만 걸리고, 값을 바꾸거나 노드를 옮겨도 기하 캐시가 옛 값을 쓰지 않는지 본다.
// - 크롬 경로는 CHROME_PATH 로 바꿀 수 있다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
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

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>textweight</title><style>body{margin:0;background:#000}canvas{width:100vw;height:100vh;display:block}</style>");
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
try {
	const page = await browser.newPage();
	const pageErrorList = [];
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await page.setViewport({ width: 640, height: 480, deviceScaleFactor: 1 });
	await gotoPage(page, `http://127.0.0.1:${port}/`);
	const result = await page.evaluate(async () => {
		const System = globalThis;
		const { Engine, EngineConfiguration, RichText, Scene, Text, TextRenderMode, UILabel, Vector2, WorldNode } = await import("/import.js");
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
		engineConfiguration.referenceResolutionSize = Vector2.create(640, 480);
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
		const textStringTextureCache = graphic.getTextStringTextureCache();
		const width = webGL2RenderingContext.drawingBufferWidth;
		const height = webGL2RenderingContext.drawingBufferHeight;
		// 그리고 화소 읽기. (위 줄부터, RGBA)
		const capture = async (draw) => {
			drawPhase = draw;
			await waitFrames(2);
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			const flipped = new Uint8Array(pixels.length);
			for (let row = 0; row < height; ++row) {
				flipped.set(pixels.subarray((height - 1 - row) * width * 4, (height - row) * width * 4), row * width * 4);
			}
			return flipped;
		};
		const sumInk = (pixels) => {
			let sum = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				sum += pixels[index] / 255;
			}
			return sum;
		};
		const readMaximumDifference = (first, second) => first.reduce((maximum, value, index) => System.Math.max(maximum, System.Math.abs(value - second[index])), 0);

		// 굵은 I 의 획을 훑은 줄. (글자 크기 x 배율이 120 픽셀이면 155 번째 줄이 획의 가운데 높이다)
		const drawStem = (textWeight, textSoftness, fontSize = 120, scale = 1) => (target) => {
			target.setTextRenderMode(TextRenderMode.distanceField);
			target.setTextWeight(textWeight);
			target.setTextSoftness(textSoftness);
			target.setFillColor("#ffffff");
			target.setTextAlign("left");
			target.setFontString(`bold ${fontSize}px sans-serif`);
			target.translate(100, 200);
			target.scale(scale, scale);
			target.drawFillText("I", 0, 0);
		};
		// 훑은 줄의 획 폭(덮인 정도의 합), 중간 화소 수, 이어진 덩어리 수.
		const measureStem = (pixels, row = 155) => {
			let stemWidth = 0;
			let middleCount = 0;
			let runCount = 0;
			let isPreviousInk = false;
			for (let column = 0; column < width; ++column) {
				const value = pixels[(row * width + column) * 4];
				stemWidth += value / 255;
				middleCount += value > 2 && value < 253 ? 1 : 0;
				runCount += value > 0 && !isPreviousInk ? 1 : 0;
				isPreviousInk = value > 0;
			}
			return { width: stemWidth, middleCount, runCount };
		};
		const statistics = {};
		statistics.initialValues = [graphic.getTextWeight(), graphic.getTextSoftness()];
		const plainStemPixels = await capture(drawStem(0, 0));
		const heavyStemPixels = await capture(drawStem(0.025, 0));
		statistics.plainStem = measureStem(plainStemPixels);
		statistics.heavyStem = measureStem(heavyStemPixels);
		statistics.thinStem = measureStem(await capture(drawStem(-0.025, 0)));
		statistics.softStem = measureStem(await capture(drawStem(0, 0.03)));

		// 같은 비율은 글자 크기에 따라 커지고, 변환 배율로 키운 글자도 화면 크기가 같으면 같다. (60 픽셀 글자는 178 번째 줄이 가운데 높이)
		statistics.halfPlainStem = measureStem(await capture(drawStem(0, 0, 60)), 178);
		statistics.halfHeavyStem = measureStem(await capture(drawStem(0.025, 0, 60)), 178);
		statistics.scaledPlainStem = measureStem(await capture(drawStem(0, 0, 30, 4)));
		statistics.scaledHeavyStem = measureStem(await capture(drawStem(0.025, 0, 30, 4)));

		// 한계를 넘는 값은 멈춘다. (120 픽셀 글자의 한계 0.0385 는 4.63 픽셀, 굵기를 먼저 걸고 남은 거리만 부드럽게)
		const limitStemPixels = await capture(drawStem(5, 0));
		statistics.limitStem = measureStem(limitStemPixels);
		statistics.limitThinStem = measureStem(await capture(drawStem(-5, 0)));
		statistics.limitSoftStem = measureStem(await capture(drawStem(0, 5)));
		statistics.limitBothMaximum = readMaximumDifference(limitStemPixels, await capture(drawStem(5, 5)));

		// 바깥선 8 픽셀을 깔고 글자를 얹은 획: 바깥 끝은 굵기만큼 나가고, 보이는 바깥선 폭은 그대로다.
		const measureOutline = async (textWeight) => {
			const pixels = await capture((target) => {
				target.setTextRenderMode(TextRenderMode.distanceField);
				target.setTextWeight(textWeight);
				target.setTextAlign("left");
				target.setFontString("bold 120px sans-serif");
				target.setStrokeColor("#ff0000");
				target.drawStrokeText("I", 100, 200, 8);
				target.setFillColor("#ffffff");
				target.drawFillText("I", 100, 200);
			});
			let totalWidth = 0;
			let faceWidth = 0;
			for (let column = 0; column < width; ++column) {
				totalWidth += pixels[(155 * width + column) * 4] / 255;
				faceWidth += pixels[(155 * width + column) * 4 + 1] / 255;
			}
			return { totalWidth, faceWidth };
		};
		statistics.plainOutline = await measureOutline(0);
		statistics.heavyOutline = await measureOutline(0.025);
		statistics.thinOutline = await measureOutline(-0.025);

		// 여러 줄 글의 잉크 양. (textdistancefieldchrome 과 같은 세 줄)
		const drawLines = (textRenderMode, valueList) => (target) => {
			target.setTextRenderMode(textRenderMode);
			target.setTextAlign("left");
			target.setFillColor("#ffffff");
			[[18.4, "저장하기 Save 12"], [11, "손님이 바라는 것 28"], [14, "30,000 7/14 850"]].forEach(([size, text], lineIndex) => {
				const [textWeight, textSoftness] = valueList[lineIndex % valueList.length];
				target.setTextWeight(textWeight);
				target.setTextSoftness(textSoftness);
				target.pushState();
				target.translate(20.37, 70.4 + lineIndex * 70);
				target.scale(2.61, 2.61);
				target.setFontString(`500 ${size}px sans-serif`);
				target.drawFillText(text, 0, 0);
				target.popState();
			});
		};
		const plainLinePixels = await capture(drawLines(TextRenderMode.distanceField, [[0, 0]]));
		const bakedGlyphCount = textStringTextureCache.readAtlasStatistics().bakedGlyphCount;
		const plainInk = sumInk(plainLinePixels);
		const inkRatioList = [];
		for (const textWeight of [-0.03, -0.015, 0.015, 0.03]) {
			inkRatioList.push(sumInk(await capture(drawLines(TextRenderMode.distanceField, [[textWeight, 0]]))) / plainInk);
		}
		statistics.inkRatioList = inkRatioList;
		statistics.softInkRatio = sumInk(await capture(drawLines(TextRenderMode.distanceField, [[0, 0.03]]))) / plainInk;

		// 글자마다 값이 달라도 한 묶음이고, 묶지 않고 그려도, 셰이더로 섞어도 같은 화소다.
		const mixedValueList = [[0.03, 0], [-0.01, 0.04], [0, 0.02]];
		const mixedPixels = await capture(drawLines(TextRenderMode.distanceField, mixedValueList));
		statistics.drawCallCount = graphic.getLastFrameDrawCallCount();
		graphic.setBatchingEnabled(false);
		statistics.unbatchedMaximum = readMaximumDifference(mixedPixels, await capture(drawLines(TextRenderMode.distanceField, mixedValueList)));
		graphic.setBatchingEnabled(true);
		statistics.blendMaximum = readMaximumDifference(mixedPixels, await capture((target) => {
			target.setBlendMode("lighten");
			drawLines(TextRenderMode.distanceField, mixedValueList)(target);
			target.setBlendMode("source-over");
		}));
		statistics.bakedGrowth = textStringTextureCache.readAtlasStatistics().bakedGlyphCount - bakedGlyphCount;

		// 구운 글자는 그대로다.
		statistics.bitmapMaximum = readMaximumDifference(await capture(drawLines(TextRenderMode.bitmap, [[0, 0]])), await capture(drawLines(TextRenderMode.bitmap, mixedValueList)));

		// 상태에 들고, 수가 아닌 값과 null 은 바꾸지 않고, 부드러움의 음수는 0 이다.
		drawPhase = null;
		await waitFrames(1);
		graphic.setTextWeight(0.01);
		graphic.setTextSoftness(0.02);
		graphic.pushState();
		graphic.setTextWeight(0.03);
		graphic.setTextSoftness(-1);
		statistics.insideValues = [graphic.getTextWeight(), graphic.getTextSoftness()];
		graphic.popState();
		graphic.setTextWeight(null);
		graphic.setTextWeight(NaN);
		graphic.setTextSoftness(undefined);
		statistics.restoredValues = [graphic.getTextWeight(), graphic.getTextSoftness()];
		graphic.setTextWeight(0);
		graphic.setTextSoftness(0);

		// 컴포넌트: null 이면 Graphic 값을 따르고, 정하면 그 값이 대신한다. 값을 바꾸거나 노드를 옮겨도 기하 캐시가 옛 값을 쓰지 않는다.
		const componentTable = {};
		for (const [name, create] of [
			["text", (node) => {
				const text = node.addComponent(Text);
				text.setText("I");
				return text;
			}],
			["richText", (node) => {
				const richText = node.addComponent(RichText);
				richText.setText("<b>I</b>");
				return richText;
			}],
			["label", (node) => {
				const label = node.addComponent(UILabel);
				label.setText("I");
				return label;
			}],
		]) {
			const node = new WorldNode();
			node.setContentSize(Vector2.create(200, 160));
			node.setLocalPosition(Vector2.create(200, 155));
			const component = create(node);
			const initialValues = [component.getTextWeight(), component.getTextSoftness()];
			component.setFontSize(120);
			component.setBold(true);
			component.setTextColor("#ffffff");
			component.setTextRenderMode(TextRenderMode.distanceField);
			let graphicWeight = 0;
			const drawComponentNode = (target) => {
				target.setTextWeight(graphicWeight);
				target.drawNode(node);
				statistics.weightAfterDraw = target.getTextWeight();
			};
			const plainWidth = measureStem(await capture(drawComponentNode)).width;
			graphicWeight = 0.025;
			const inheritedWidth = measureStem(await capture(drawComponentNode)).width;
			component.setTextWeight(-0.025);
			const ownWidth = measureStem(await capture(drawComponentNode)).width;
			const isGraphicWeightKept = statistics.weightAfterDraw === 0.025;
			node.setLocalPosition(Vector2.create(217, 155));
			const movedWidth = measureStem(await capture(drawComponentNode)).width;
			component.setTextWeight(0);
			component.setTextSoftness(0.03);
			const softStem = measureStem(await capture(drawComponentNode));
			componentTable[name] = { initialValues, ownValues: [component.getTextWeight(), component.getTextSoftness()], plainWidth, inheritedDelta: inheritedWidth - plainWidth, ownDelta: ownWidth - plainWidth, movedDelta: movedWidth - plainWidth, softDelta: softStem.width - plainWidth, softMiddleCount: softStem.middleCount, isGraphicWeightKept };
		}
		statistics.componentTable = componentTable;
		statistics.glError = webGL2RenderingContext.getError();
		return statistics;
	});

	const checkNear = (actual, expected, tolerance, message) => check(System.Math.abs(actual - expected) <= tolerance, `${message} ${actual.toFixed(3)} (기준 ${expected})`);
	checkEqual(pageErrorList.length, 0, "페이지 오류 " + pageErrorList.join(" / "));
	checkEqual(result.initialValues.join(","), "0,0", "Graphic 의 처음 값");
	check(result.plainStem.width > 10 && result.plainStem.runCount === 1, `획 폭 ${result.plainStem.width.toFixed(2)}, 덩어리 ${result.plainStem.runCount}`);

	// 굵기 0.025 는 120 픽셀 글자의 획을 3 픽셀 굵게 하고, 가장자리 폭은 그대로다.
	checkNear(result.heavyStem.width - result.plainStem.width, 3, 0.15, "굵기 0.025 의 획 폭 변화");
	checkNear(result.thinStem.width - result.plainStem.width, -3, 0.15, "굵기 -0.025 의 획 폭 변화");
	check(result.plainStem.middleCount <= 4 && result.heavyStem.middleCount <= 4 && result.thinStem.middleCount <= 4, `중간 화소 ${result.plainStem.middleCount}, ${result.heavyStem.middleCount}, ${result.thinStem.middleCount}`);
	checkNear(result.halfHeavyStem.width - result.halfPlainStem.width, 1.5, 0.15, "60 픽셀 글자의 획 폭 변화");
	checkNear(result.scaledHeavyStem.width - result.scaledPlainStem.width, 3, 0.15, "네 배로 키운 30 픽셀 글자의 획 폭 변화");

	// 부드러움 0.03 은 획 폭은 두고 양쪽 가장자리를 3.6 픽셀씩 넓힌다.
	checkNear(result.softStem.width - result.plainStem.width, 0, 0.15, "부드러움 0.03 의 획 폭 변화");
	check(result.softStem.middleCount >= 7 && result.softStem.middleCount <= 11, "부드러움 0.03 의 중간 화소 " + result.softStem.middleCount);

	// 한계.
	checkNear(result.limitStem.width - result.plainStem.width, 4.63, 0.3, "한계를 넘는 굵기의 획 폭 변화");
	checkNear(result.limitThinStem.width - result.plainStem.width, -4.63, 0.3, "한계를 넘는 음수 굵기의 획 폭 변화");
	checkNear(result.limitSoftStem.width - result.plainStem.width, 0, 0.3, "한계를 넘는 부드러움의 획 폭 변화");
	check(result.limitStem.runCount === 1 && result.limitThinStem.runCount === 1 && result.limitSoftStem.runCount === 1, "한계에서도 획은 한 덩어리");
	check(result.limitStem.middleCount <= 4 && result.limitSoftStem.middleCount <= 14, `한계의 중간 화소 ${result.limitStem.middleCount}, ${result.limitSoftStem.middleCount}`);
	check(result.limitBothMaximum <= 2, "굵기가 한계면 부드러움은 걸리지 않는다 " + result.limitBothMaximum);

	// 바깥선.
	const outlineWidth = result.plainOutline.totalWidth - result.plainOutline.faceWidth;
	checkNear(result.heavyOutline.totalWidth - result.plainOutline.totalWidth, 3, 0.2, "굵기 0.025 의 바깥선 바깥 끝");
	checkNear(result.thinOutline.totalWidth - result.plainOutline.totalWidth, -3, 0.2, "굵기 -0.025 의 바깥선 바깥 끝");
	checkNear(outlineWidth, 8, 1, "보이는 바깥선 폭 둘");
	checkNear(result.heavyOutline.totalWidth - result.heavyOutline.faceWidth - outlineWidth, 0, 0.2, "굵은 글자의 보이는 바깥선 폭 변화");
	checkNear(result.thinOutline.totalWidth - result.thinOutline.faceWidth - outlineWidth, 0, 0.2, "가는 글자의 보이는 바깥선 폭 변화");

	// 잉크 양.
	const [thinnest, thinner, heavier, heaviest] = result.inkRatioList;
	check(thinnest < thinner - 0.05 && thinner < 0.95 && heavier > 1.05 && heaviest > heavier + 0.05, "굵기에 따른 잉크 양 비율 " + result.inkRatioList.map((ratio) => ratio.toFixed(3)).join(", "));
	check(result.softInkRatio > 0.95 && result.softInkRatio < 1.05, "부드러움의 잉크 양 비율 " + result.softInkRatio.toFixed(3));

	check(result.drawCallCount <= 2, "값이 다른 세 줄 드로 콜 " + result.drawCallCount);
	check(result.unbatchedMaximum <= 2, "묶지 않고 그린 것과의 가장 큰 차이 " + result.unbatchedMaximum);
	check(result.blendMaximum <= 2, "셰이더로 섞은 것과의 가장 큰 차이 " + result.blendMaximum);
	checkEqual(result.bakedGrowth, 0, "굵기와 부드러움이 바뀐 글자는 다시 굽지 않는다");
	checkEqual(result.bitmapMaximum, 0, "구운 글자는 그대로");
	checkEqual(result.insideValues.join(","), "0.03,0", "상태 안의 값");
	checkEqual(result.restoredValues.join(","), "0.01,0.02", "되돌린 값");

	for (const [name, component] of System.Object.entries(result.componentTable)) {
		checkEqual(JSON.stringify(component.initialValues), "[null,null]", name + " 의 처음 값");
		checkEqual(JSON.stringify(component.ownValues), "[0,0.03]", name + " 의 값");
		check(component.plainWidth > 10, `${name} 의 획 폭 ${component.plainWidth}`);
		checkNear(component.inheritedDelta, 3, 0.15, name + " 이 따른 Graphic 굵기");
		checkNear(component.ownDelta, -3, 0.15, name + " 의 제 굵기");
		checkNear(component.movedDelta, -3, 0.15, name + " 을 옮긴 뒤의 굵기");
		checkNear(component.softDelta, 0, 0.15, name + " 의 부드러움이 획 폭을 바꾸지 않는다");
		check(component.softMiddleCount >= 7 && component.softMiddleCount <= 11, `${name} 의 부드러운 중간 화소 ${component.softMiddleCount}`);
		check(component.isGraphicWeightKept, name + " 은 그린 뒤 Graphic 값을 되돌린다");
	}
	checkEqual(result.glError, 0, "GL 오류");
	console.log(`굵기에 따른 잉크 양 비율(-0.03, -0.015, 0.015, 0.03): ${result.inkRatioList.map((ratio) => ratio.toFixed(3)).join(", ")}, 부드러움 0.03: ${result.softInkRatio.toFixed(3)}`);
}
finally {
	await browser.close();
	server.close();
}
finish("textweightchrome");
