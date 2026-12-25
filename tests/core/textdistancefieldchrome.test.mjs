//==============================================================================
// 거리장 글자 그리기(TextRenderMode.distanceField)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/textdistancefieldchrome.test.mjs)
// - 화면 배율이 어중간한(2.61) 글자를 구운 그림과 거리장으로 그려, 가장자리가 두 화소 넘게 번진 몫을 견준다. (기울인 글자도 가장자리 폭을 본다)
// - 글자 속 색(글자 색, 전역 알파, 틴트), 바깥선, 이모지, 셰이더 섞기 모드, 묶지 않고 그리기가 맞는지 화소로 본다.
// - 자리와 배율이 조금 바뀌어도 다시 굽지 않는지, 글자 안티앨리어싱을 끄면 구운 그림으로 돌아가는지, 컴포넌트 설정이 그 글자에만 걸리는지 본다.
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
		response.end("<!doctype html><title>textdistancefield</title><style>body{margin:0;background:#000}canvas{width:100vw;height:100vh;display:block}</style>");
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
		const { Color, Engine, EngineConfiguration, Rect, Scene, Text, TextRenderMode, UILabel, Vector2, WorldNode } = await import("/import.js");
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
		// 가로로 훑어 바탕에서 글자 속까지 중간 화소 수가 둘 넘는 가장자리의 몫.
		const measureBlurredRatio = (pixels) => {
			let edgeCount = 0;
			let blurredCount = 0;
			for (let row = 0; row < height; ++row) {
				let middleCount = -1;
				for (let column = 0; column < width; ++column) {
					const value = pixels[(row * width + column) * 4];
					if (value < 20) {
						middleCount = 0;
					}
					else if (value > 235) {
						if (middleCount >= 0) {
							edgeCount += middleCount <= 5 ? 1 : 0;
							blurredCount += middleCount >= 2 && middleCount <= 5 ? 1 : 0;
						}
						middleCount = -1;
					}
					else if (middleCount >= 0) {
						middleCount += 1;
					}
				}
			}
			return { edgeCount, ratio: blurredCount / System.Math.max(edgeCount, 1) };
		};
		const sumInk = (pixels) => {
			let sum = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				sum += pixels[index] / 255;
			}
			return sum;
		};
		const drawLines = (textRenderMode) => (target) => {
			target.setTextRenderMode(textRenderMode);
			target.setTextAlign("left");
			target.setFillColor("#ffffff");
			[[18.4, "저장하기 Save 12"], [11, "손님이 바라는 것 28"], [14, "30,000 7/14 850"]].forEach(([size, text], lineIndex) => {
				target.pushState();
				target.translate(20.37, 70.4 + lineIndex * 70);
				target.scale(2.61, 2.61);
				target.setFontString(`500 ${size}px sans-serif`);
				target.drawFillText(text, 0, 0);
				target.popState();
			});
		};
		const statistics = {};
		const bitmapPixels = await capture(drawLines(TextRenderMode.bitmap));
		const distancePixels = await capture(drawLines(TextRenderMode.distanceField));
		statistics.bitmap = measureBlurredRatio(bitmapPixels);
		statistics.distance = measureBlurredRatio(distancePixels);
		statistics.inkRatio = sumInk(distancePixels) / sumInk(bitmapPixels);
		statistics.drawCallCount = graphic.getLastFrameDrawCallCount();

		// 묶지 않고 그려도 같은 화소.
		graphic.setBatchingEnabled(false);
		const unbatchedPixels = await capture(drawLines(TextRenderMode.distanceField));
		graphic.setBatchingEnabled(true);
		statistics.unbatchedMaximum = unbatchedPixels.reduce((maximum, value, index) => System.Math.max(maximum, System.Math.abs(value - distancePixels[index])), 0);

		// 자리와 배율이 조금 바뀌어도 다시 굽지 않는다. (18 px x 2.61 = 47 은 48 텍셀, 2.2 배도 48 텍셀)
		const drawMoved = (scale, offset) => (target) => {
			target.setTextRenderMode(TextRenderMode.distanceField);
			target.setFontString("500 18px sans-serif");
			target.translate(20 + offset, 100 + offset);
			target.scale(scale, scale);
			target.drawFillText("움직이는 글자 123", 0, 0);
		};
		await capture(drawMoved(2.61, 0));
		const bakedGlyphCount = textStringTextureCache.readAtlasStatistics().bakedGlyphCount;
		await capture(drawMoved(2.2, 0.43));
		statistics.bakedGrowth = textStringTextureCache.readAtlasStatistics().bakedGlyphCount - bakedGlyphCount;

		// 기울인 큰 글자의 속 색: 글자 색 x 전역 알파, 틴트.
		const readBrightest = (pixels) => {
			let best = [0, 0, 0];
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] + pixels[index + 1] + pixels[index + 2] > best[0] + best[1] + best[2]) {
					best = [pixels[index], pixels[index + 1], pixels[index + 2]];
				}
			}
			return best;
		};
		const drawColored = (setup) => (target) => {
			target.setTextRenderMode(TextRenderMode.distanceField);
			target.setFontString("bold 60px sans-serif");
			target.translate(60, 160);
			target.rotate(0.2);
			target.setFillColor("#ff8040");
			setup(target);
			target.drawFillText("글자 I", 0, 0);
		};
		statistics.plainColor = readBrightest(await capture(drawColored(() => {})));
		statistics.alphaColor = readBrightest(await capture(drawColored((target) => target.setGlobalAlpha(0.5))));
		statistics.tintColor = readBrightest(await capture(drawColored((target) => target.setImageTintColor(new Color(0, 0.5, 1, 0.5)))));
		statistics.blendColor = readBrightest(await capture((target) => {
			target.setFillColor("#808080");
			target.drawRect(Rect.create(0, 0, 640, 480));
			target.setBlendMode("lighten");
			drawColored(() => {})(target);
			target.setBlendMode("source-over");
		}));

		// 바깥선 띠: 바깥선 색이 글자 둘레에만 있다.
		const strokePixels = await capture((target) => {
			target.setTextRenderMode(TextRenderMode.distanceField);
			target.setFontString("bold 120px sans-serif");
			target.setStrokeColor("#ff0000");
			target.drawStrokeText("I", 100, 200, 8);
		});
		const strokeRow = [];
		for (let column = 80; column < 180; ++column) {
			strokeRow.push(strokePixels[(155 * width + column) * 4] > 128 ? 1 : 0);
		}
		statistics.strokePattern = strokeRow.join("").replace(/0+/g, "0").replace(/1+/g, "1");
		statistics.strokeWidth = strokeRow.reduce((sum, value) => sum + value, 0);

		// 이모지는 제 색으로.
		const emojiPixels = await capture((target) => {
			target.setTextRenderMode(TextRenderMode.distanceField);
			target.setFontString("60px sans-serif");
			target.setFillColor("#ffffff");
			target.drawFillText("😀", 100, 160);
		});
		let yellowCount = 0;
		for (let index = 0; index < emojiPixels.length; index += 4) {
			yellowCount += emojiPixels[index] > 150 && emojiPixels[index + 2] < emojiPixels[index] - 60 ? 1 : 0;
		}
		statistics.yellowCount = yellowCount;

		// 안티앨리어싱을 끄면 구운 그림으로 돌아간다. (도트 글꼴은 흑백으로 갈라진 화소뿐)
		graphic.setTextAntialiasEnabled(false);
		const aliasedPixels = await capture((target) => {
			target.setTextRenderMode(TextRenderMode.distanceField);
			target.setFontString("20px sans-serif");
			target.setFillColor("#ffffff");
			target.drawFillText("Dot 글자", 40, 100);
		});
		graphic.setTextAntialiasEnabled(true);
		statistics.aliasedMiddleCount = aliasedPixels.reduce((sum, value, index) => sum + (index % 4 === 0 && value > 0 && value < 255 ? 1 : 0), 0);
		statistics.aliasedInk = sumInk(aliasedPixels);

		// 컴포넌트 설정은 그 글자에만 걸리고 Graphic 의 방식은 그대로다.
		const labelNode = new WorldNode();
		labelNode.setContentSize(Vector2.create(200, 40));
		const text = labelNode.addComponent(Text);
		statistics.initialMode = [graphic.getTextRenderMode(), text.getTextRenderMode()];
		text.setText("Component 글자");
		text.setTextRenderMode(TextRenderMode.distanceField);
		drawPhase = null;
		const drawnModeList = [];
		text.draw({
			getTextRenderMode: () => "bitmap",
			setTextRenderMode: (value) => drawnModeList.push(value),
			getTextWeight: () => 0,
			setTextWeight: () => {},
			getTextSoftness: () => 0,
			setTextSoftness: () => {},
			setTextDirection: () => {},
			resolveTextDirection: () => "ltr",
			resolveTextAlign: () => "center",
			setFontString: () => {},
			setTextAlign: () => {},
			setTextBaseline: () => {},
			getTextDirection: () => "ltr",
			setFillColor: () => {},
			setStrokeColor: () => {},
			drawFillText: () => drawnModeList.push("draw"),
			drawStrokeText: () => {},
		});
		statistics.drawnModeList = drawnModeList;
		const labelView = new WorldNode();
		const label = labelView.addComponent(UILabel);
		statistics.labelInitialMode = label.getTextRenderMode();
		label.setTextRenderMode(TextRenderMode.distanceField);
		statistics.labelMode = label.getTextRenderMode();
		graphic.setTextRenderMode(TextRenderMode.distanceField);
		graphic.setTextRenderMode(TextRenderMode.inherit);
		statistics.inheritMode = graphic.getTextRenderMode();
		graphic.setTextRenderMode(TextRenderMode.bitmap);
		statistics.glError = webGL2RenderingContext.getError();
		return statistics;
	});
	const isNearColor = (actual, expected) => actual.every((value, index) => System.Math.abs(value - expected[index]) <= 2);
	checkEqual(pageErrorList.length, 0, "페이지 오류 " + pageErrorList.join(" / "));
	check(result.bitmap.edgeCount > 300 && result.distance.edgeCount > 300, `가장자리 수 ${result.bitmap.edgeCount}, ${result.distance.edgeCount}`);
	check(result.distance.ratio < 0.15, `거리장의 두 화소 넘게 번진 가장자리 ${(result.distance.ratio * 100).toFixed(1)}%`);
	check(result.distance.ratio < result.bitmap.ratio * 0.5, `구운 그림 ${(result.bitmap.ratio * 100).toFixed(1)}% 의 반보다 적다`);
	check(result.inkRatio > 0.8 && result.inkRatio < 1.1, `잉크 양 비율 ${result.inkRatio.toFixed(3)}`);
	check(result.drawCallCount <= 2, "거리장 세 줄 드로 콜 " + result.drawCallCount);
	check(result.unbatchedMaximum <= 2, "묶지 않고 그린 것과의 가장 큰 차이 " + result.unbatchedMaximum);
	checkEqual(result.bakedGrowth, 0, "자리와 배율이 조금 바뀐 글자는 다시 굽지 않는다");
	check(isNearColor(result.plainColor, [255, 128, 64]), "글자 색 " + result.plainColor);
	check(isNearColor(result.alphaColor, [128, 64, 32]), "전역 알파 " + result.alphaColor);
	check(isNearColor(result.tintColor, [128, 96, 64]), "틴트 " + result.tintColor);
	check(isNearColor(result.blendColor, [255, 128, 128]), "셰이더 섞기(lighten) " + result.blendColor);
	checkEqual(result.strokePattern, "01010", "바깥선은 획의 양옆 띠");
	check(result.strokeWidth >= 14 && result.strokeWidth <= 18, "바깥선 띠 둘의 너비 " + result.strokeWidth);
	check(result.yellowCount > 500, "이모지의 노란 화소 " + result.yellowCount);
	checkEqual(result.aliasedMiddleCount, 0, "안티앨리어싱을 끄면 중간 화소가 없다");
	check(result.aliasedInk > 50, "안티앨리어싱을 끈 글자의 잉크 " + result.aliasedInk);
	checkEqual(result.initialMode.join(","), "bitmap,inherit", "처음 방식");
	checkEqual(result.drawnModeList.join(","), "distanceField,draw,bitmap", "Text 는 제 방식으로 그리고 되돌린다");
	checkEqual(result.labelInitialMode, "inherit", "UILabel 의 처음 방식");
	checkEqual(result.labelMode, "distanceField", "UILabel 의 방식");
	checkEqual(result.inheritMode, "distanceField", "Graphic 은 inherit 를 받지 않는다");
	checkEqual(result.glError, 0, "GL 오류");
	console.log(`두 화소 넘게 번진 가장자리: 구운 그림 ${(result.bitmap.ratio * 100).toFixed(1)}%, 거리장 ${(result.distance.ratio * 100).toFixed(1)}%`);
}
finally {
	await browser.close();
	server.close();
}
finish("textdistancefieldchrome");
