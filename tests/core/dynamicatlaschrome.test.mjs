//==============================================================================
// 실행 중 아틀라스의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/dynamicatlaschrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 640 x 480 캔버스에 그린다. 러스트 판 시험(src/core/dynamicatlastests.rs)과 같은 장면, 같은 기준이다.
// - 크기가 다른 아이콘 200 개(잡음과 반투명)를 섞어 그려 켠 것과 끈 것의 화소와 그리기 호출 수를 견준다.
//   화소 그대로 놓은 것은 차이 0, 늘리고 돌리고 줄인 것은 보간의 끝자리(2 이하)다.
// - 모으지 않는 것(캔버스, 스무딩 끔, 밉맵 켬, 그림 밖 조각, 아주 줄인 것, 큰 그림, 렌더 타깃 그림, 바꿔 끼운 셰이더 자리)은 수가 늘지 않고 화면이 같다.
// - 작은 장에서 그림을 바꿔 가며 놓고 다시 쓰고, 기하 캐시로 다시 그리는 컴포넌트도 화면이 같다. 사라진 그림의 자리를 놓고, 컨텍스트를 되살린 뒤에도 같다.
// - GPU 메모리 셈에 장이 잡힌다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>dynamicatlas</title><body></body>");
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

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 를 모아 돌려준다)
//==============================================================================
async function runPageTest() {
	const { Graphic, Rect, Vector2, Color, RenderTarget, WorldNode, Sprite, Pivot } = await import("/import.js");
	const WIDTH = 640;
	const HEIGHT = 480;
	const ICON_COUNT = 200;
	const resultList = [];
	const noteList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const createGraphic = () => {
		const canvas = document.createElement("canvas");
		canvas.width = WIDTH;
		canvas.height = HEIGHT;
		return new Graphic(canvas, true, true, undefined, true);
	};
	let graphic = createGraphic();
	const readRandomSource = (seed) => {
		let state = seed >>> 0;
		return (limit) => {
			state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
			return (state >>> 8) % limit;
		};
	};
	// 잡음 그림. (넷에 하나는 반투명, 가장자리가 저마다 다른 색이라 새면 드러난다)
	const createNoiseData = (width, height, seed) => {
		const readRandom = readRandomSource(seed);
		const data = new ImageData(width, height);
		for (let index = 0; index < width * height; ++index) {
			data.data[index * 4] = readRandom(256);
			data.data[index * 4 + 1] = readRandom(256);
			data.data[index * 4 + 2] = readRandom(256);
			data.data[index * 4 + 3] = readRandom(4) === 0 ? 128 : 255;
		}
		return data;
	};
	const createIcon = async (index) => await createImageBitmap(createNoiseData(16 + (index * 7) % 33, 16 + (index * 5) % 33, index + 1));
	const iconList = [];
	for (let index = 0; index < ICON_COUNT; ++index) {
		iconList.push(await createIcon(index));
	}
	// 프레임 하나를 그려 화소와 그 프레임의 그리기 호출 수를 돌려준다.
	const drawFrame = (drawCallback, target = graphic) => {
		target.beginFrameStatistics();
		target.applySettings(null);
		target.setFillColor("#406080");
		target.drawRect(Rect.create(0, 0, WIDTH, HEIGHT));
		drawCallback(target);
		target.flushBatch();
		const pixels = target.readFramebufferPixels().pixels;
		target.beginFrameStatistics();
		return { pixels: pixels, drawCallCount: target.getLastFrameDrawCallCount() };
	};
	const readMaximumDifference = (first, second) => {
		let maximum = 0;
		for (let index = 0; index < first.length; ++index) {
			maximum = Math.max(maximum, Math.abs(first[index] - second[index]));
		}
		return maximum;
	};
	const readDifferentPixelCount = (first, second) => {
		let count = 0;
		for (let index = 0; index < first.length; index += 4) {
			count += first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] ? 1 : 0;
		}
		return count;
	};
	// 켠 것과 끈 것 견주기.
	const compare = (name, drawCallback, tolerance, imageCount) => {
		graphic.setDynamicAtlasEnabled(false);
		const off = drawFrame(drawCallback);
		graphic.setDynamicAtlasEnabled(true);
		drawFrame(drawCallback);
		const on = drawFrame(drawCallback);
		const difference = readMaximumDifference(off.pixels, on.pixels);
		noteList.push(`${name}: 그리기 호출 ${off.drawCallCount} -> ${on.drawCallCount}, 가장 큰 차이 ${difference}, 다른 화소 ${readDifferentPixelCount(off.pixels, on.pixels)}, 모은 그림 ${graphic.getDynamicAtlasImageCount()}, 장 ${graphic.getDynamicAtlasPageCount()}`);
		check(difference <= tolerance, name + " 의 화면이 같다 (차이 " + difference + ")");
		check(imageCount === null || graphic.getDynamicAtlasImageCount() === imageCount, name + " 의 모은 그림 수 " + graphic.getDynamicAtlasImageCount());
		return { off: off, on: on };
	};

	// 아이콘 200 개를 섞어 그리기.
	check(graphic.isDynamicAtlasEnabled() === false && graphic.getDynamicAtlasPageCount() === 0 && graphic.getDynamicAtlasPageSize() === 2048 && graphic.getDynamicAtlasMaximumImageSize() === 256, "기본은 꺼짐, 한 장 2048, 그림 256");
	const drawIcons = (scale, radian, offset) => (target) => {
		for (let index = 0; index < ICON_COUNT; ++index) {
			const icon = iconList[(index * 37) % ICON_COUNT];
			target.pushState();
			target.translate((index % 20) * 32 + offset, Math.floor(index / 20) * 48 + offset);
			target.rotate(radian);
			target.drawImage(icon, Vector2.create(0, 0), Vector2.create(icon.width * scale, icon.height * scale));
			target.popState();
		}
	};
	const pixelAligned = compare("화소 그대로", drawIcons(1, 0, 0), 0, ICON_COUNT);
	check(pixelAligned.off.drawCallCount >= 12 && pixelAligned.on.drawCallCount === 1, "그리기 호출이 한 번으로 준다 " + pixelAligned.off.drawCallCount + " -> " + pixelAligned.on.drawCallCount);
	compare("2 배", drawIcons(2, 0, 0), 2, ICON_COUNT);
	compare("2.7 배에 소수 자리", drawIcons(2.7, 0, 0.3), 2, ICON_COUNT);
	compare("0.6 배", drawIcons(0.6, 0, 0.4), 2, ICON_COUNT);
	compare("돌림", drawIcons(1.3, 0.4, 0.2), 2, ICON_COUNT);
	const magnified = compare("8 배", (target) => target.drawImage(iconList[3], Vector2.create(20.5, 20.5), Vector2.create(iconList[3].width * 8, iconList[3].height * 8)), 2, 1);
	check(magnified.on.pixels.some((value, index) => index % 4 < 3 && value !== magnified.on.pixels[index % 4]), "무언가 그렸다");

	// 조각, 뒤집기, 나인 슬라이스, 틴트와 투명도, 셰이더 섞기.
	compare("조각과 나인 슬라이스", (target) => {
		target.drawImageWithSourceAndDestination(iconList[5], 4, 3, 9, 8, 10, 10, 90, 80);
		target.drawImage(iconList[6], Vector2.create(200, 10), Vector2.create(-60, 50));
		target.drawImageWithNineSlice(iconList[7], Vector2.create(220, 10), Vector2.create(180, 120), Rect.create(5, 5, 5, 5));
		target.setImageTintColor(Color.create(1, 0, 0, 0.5));
		target.setGlobalAlpha(0.7);
		target.drawImage(iconList[8], Vector2.create(420, 10), Vector2.create(60, 60));
		target.setImageTintColor(null);
		target.setGlobalAlpha(1);
		target.setBlendMode("overlay");
		target.drawImage(iconList[9], Vector2.create(500, 10), Vector2.create(60, 60));
		target.setBlendMode("source-over");
	}, 2, 5);

	// 모으지 않는 것.
	const canvasImage = document.createElement("canvas");
	canvasImage.width = 32;
	canvasImage.height = 32;
	canvasImage.getContext("2d").putImageData(createNoiseData(32, 32, 77), 0, 0);
	const offscreenImage = new OffscreenCanvas(32, 32);
	offscreenImage.getContext("2d").putImageData(createNoiseData(32, 32, 78), 0, 0);
	const largeImage = await createImageBitmap(createNoiseData(300, 40, 79));
	const renderTarget = new RenderTarget(graphic.getWebGL2RenderingContext(), 32, 32);
	compare("모으지 않는 것", (target) => {
		target.drawImage(canvasImage, Vector2.create(10, 10), Vector2.create(32, 32));
		target.drawImage(offscreenImage, Vector2.create(50, 10), Vector2.create(32, 32));
		target.drawImage(largeImage, Vector2.create(90, 10), Vector2.create(300, 40));
		target.drawImage(renderTarget.getColorImage(), Vector2.create(400, 10), Vector2.create(32, 32));
		target.drawImageWithSourceAndDestination(iconList[10], -4, -4, 40, 40, 10, 100, 80, 80);
		target.drawImage(iconList[11], Vector2.create(100, 100), Vector2.create(5, 5));
		target.setImageSmoothingEnabled(false);
		target.drawImage(iconList[12], Vector2.create(150, 100), Vector2.create(60, 60));
		target.setImageSmoothingEnabled(true);
		target.setImageMipmapEnabled(true);
		target.drawImage(iconList[13], Vector2.create(250, 100), Vector2.create(60, 60));
		target.setImageMipmapEnabled(false);
	}, 0, 0);
	graphic.setDynamicAtlasMaximumImageSize(300);
	compare("한도를 올리면 큰 그림도 모은다", (target) => target.drawImage(largeImage, Vector2.create(90, 10), Vector2.create(300, 40)), 0, 1);
	graphic.setDynamicAtlasMaximumImageSize(256);

	// GPU 메모리 셈. (2048 x 2048 x 4)
	graphic.setDynamicAtlasEnabled(false);
	const readTextureBytes = () => graphic.readGpuMemoryUsage().kindTable.texture.bytes;
	const freshIcon = await createIcon(999);
	const beforeBytes = readTextureBytes();
	graphic.setDynamicAtlasEnabled(true);
	check(graphic.prepareImage(freshIcon) === true && graphic.getDynamicAtlasImageCount() === 1, "미리 올리기도 모은다");
	check(readTextureBytes() - beforeBytes === 2048 * 2048 * 4, "장이 GPU 메모리 셈에 잡히고 잠깐 지은 텍스처는 지운다 " + (readTextureBytes() - beforeBytes));
	graphic.setDynamicAtlasEnabled(false);
	check(readTextureBytes() === beforeBytes && graphic.getDynamicAtlasPageCount() === 0, "끄면 장을 지운다");

	// 작은 장에서 놓고 다시 쓰기. (한 장 128, 아이콘 묶음을 바꿔 가며 61 프레임씩 그린다, 네 장에 다 들지 않는다)
	graphic.setDynamicAtlasPageSize(128);
	const drawGroup = (groupIndex) => (target) => {
		for (let index = 0; index < 20; ++index) {
			const icon = iconList[groupIndex * 20 + index];
			target.drawImage(icon, Vector2.create((index % 10) * 60, Math.floor(index / 10) * 60), Vector2.create(icon.width, icon.height));
		}
	};
	const referenceList = [];
	for (let groupIndex = 0; groupIndex < 10; ++groupIndex) {
		referenceList.push(drawFrame(drawGroup(groupIndex)));
	}
	graphic.setDynamicAtlasEnabled(true);
	let isSame = true;
	let maximumPageCount = 0;
	const drawCallCountList = [];
	for (let round = 0; round < 2; ++round) {
		for (let groupIndex = 0; groupIndex < 10; ++groupIndex) {
			for (let frame = 0; frame < 32; ++frame) {
				graphic.beginFrameStatistics();
				graphic.beginFrameStatistics();
				graphic.applySettings(null);
				drawGroup(groupIndex)(graphic);
				graphic.flushBatch();
			}
			const drawn = drawFrame(drawGroup(groupIndex));
			drawCallCountList.push(drawn.drawCallCount);
			isSame = isSame && readMaximumDifference(drawn.pixels, referenceList[groupIndex].pixels) === 0;
			maximumPageCount = Math.max(maximumPageCount, graphic.getDynamicAtlasPageCount());
		}
	}
	noteList.push(`놓고 다시 쓰기: 장 ${maximumPageCount}, 모은 그림 ${graphic.getDynamicAtlasImageCount()}, 그리기 호출 ${referenceList.map((reference) => reference.drawCallCount).join(" ")} -> ${drawCallCountList.join(" ")}`);
	check(isSame, "자리를 놓고 다시 써도 화면이 같다");
	check(maximumPageCount <= 4 && drawCallCountList.every((count) => count === 1), "장 수 한도 안에서 묶음 하나로 그린다");
	// 한 프레임에 200 개를 모두 그리면 네 장에 다 들지 않는다. (남은 것은 제 텍스처로)
	const crowded = compare("다 차면 따로 그린다", drawIcons(1, 0, 0), 0, null);
	check(graphic.getDynamicAtlasPageCount() === 4 && graphic.getDynamicAtlasImageCount() > 20 && graphic.getDynamicAtlasImageCount() < ICON_COUNT, "네 장까지만 모은다 " + graphic.getDynamicAtlasImageCount() + ", 그리기 호출 " + crowded.on.drawCallCount);

	// 기하 캐시로 다시 그리는 스프라이트. (자리를 놓으면 적어 둔 정점을 잊는다)
	const createSpriteScene = () => {
		const rootNode = new WorldNode();
		rootNode.setPivot(Pivot.topLeft);
		rootNode.setContentSize(Vector2.create(WIDTH, HEIGHT));
		for (let index = 0; index < 20; ++index) {
			const icon = iconList[index];
			const node = new WorldNode();
			node.setPivot(Pivot.topLeft);
			node.setContentSize(Vector2.create(icon.width, icon.height));
			node.setLocalPosition(Vector2.create((index % 10) * 60, Math.floor(index / 10) * 60));
			node.addComponent(Sprite).setImage(icon);
			rootNode.addChild(node);
		}
		return rootNode;
	};
	graphic.setDynamicAtlasEnabled(false);
	const spriteScene = createSpriteScene();
	const spriteReference = drawFrame((target) => target.drawNode(spriteScene));
	graphic.setDynamicAtlasEnabled(true);
	let isSpriteSame = true;
	for (let frame = 0; frame < 200; ++frame) {
		// 캐시로만 그리는 동안 다른 그림이 들어와 자리를 다툰다.
		const drawn = drawFrame((target) => {
			target.drawNode(spriteScene);
			target.pushState();
			target.setTransform(1, 0, 0, 1, 0, 200);
			drawGroup(1 + Math.floor(frame / 40) % 9)(target);
			target.popState();
		});
		if (frame % 13 === 0) {
			for (let index = 0; index < 120 * WIDTH * 4 && isSpriteSame; ++index) {
				isSpriteSame = drawn.pixels[index] === spriteReference.pixels[index];
			}
		}
	}
	check(isSpriteSame, "기하 캐시로 다시 그린 스프라이트가 그대로다");
	// 스프라이트를 쉬는 동안 자리를 빼앗긴 뒤 다시 그린다. (적어 둔 정점이 옛 자리를 읽으면 다른 그림이 나온다)
	for (let groupIndex = 1; groupIndex < 10; ++groupIndex) {
		for (let frame = 0; frame < 62; ++frame) {
			graphic.beginFrameStatistics();
		}
		drawFrame(drawGroup(groupIndex));
	}
	check(readMaximumDifference(drawFrame((target) => target.drawNode(spriteScene)).pixels, spriteReference.pixels) === 0, "쉬었다 그린 스프라이트가 그대로다");
	drawFrame((target) => target.drawNode(spriteScene));
	const cachedFrame = drawFrame((target) => target.drawNode(spriteScene));
	check(graphic.getLastFrameGeometryCacheHitCount() === 20 && readMaximumDifference(cachedFrame.pixels, spriteReference.pixels) === 0, "기하 캐시로 스무 개를 다시 그린다 " + graphic.getLastFrameGeometryCacheHitCount() + ", 그리기 호출 " + cachedFrame.drawCallCount);

	// 사라진 그림의 자리를 놓기.
	graphic.setDynamicAtlasEnabled(false);
	graphic.setDynamicAtlasPageSize(2048);
	graphic.setDynamicAtlasEnabled(true);
	if (typeof gc === "function") {
		await (async () => {
			for (let index = 0; index < 5; ++index) {
				graphic.prepareImage(await createIcon(500 + index));
			}
		})();
		check(graphic.getDynamicAtlasImageCount() === 5, "다섯을 모았다");
		for (let attempt = 0; attempt < 5 && graphic.getDynamicAtlasImageCount() > 0; ++attempt) {
			await new Promise((resolve) => setTimeout(resolve, 20));
			gc();
			for (let frame = 0; frame < 600; ++frame) {
				graphic.beginFrameStatistics();
			}
		}
		check(graphic.getDynamicAtlasImageCount() === 0 && graphic.getDynamicAtlasPageCount() === 0, "사라진 그림의 자리를 놓고 빈 장을 지운다 " + graphic.getDynamicAtlasImageCount());
	}
	else {
		check(false, "gc 가 없다 (--js-flags=--expose-gc)");
	}

	// 컨텍스트를 잃었다 되찾은 뒤.
	graphic = createGraphic();
	graphic.setDynamicAtlasEnabled(true);
	const beforeLost = drawFrame(drawIcons(1, 0, 0));
	const loseContextExtension = graphic.getWebGL2RenderingContext().getExtension("WEBGL_lose_context");
	const canvas = graphic.getCanvas();
	const waitForEvent = (name) => new Promise((resolve) => canvas.addEventListener(name, () => setTimeout(resolve, 0), { once: true }));
	const lostPromise = waitForEvent("webglcontextlost");
	loseContextExtension.loseContext();
	await lostPromise;
	const restoredPromise = waitForEvent("webglcontextrestored");
	loseContextExtension.restoreContext();
	await restoredPromise;
	check(graphic.getDynamicAtlasImageCount() === 0, "되살리면 처음부터 다시 모은다");
	const afterRestored = drawFrame(drawIcons(1, 0, 0));
	check(readMaximumDifference(beforeLost.pixels, afterRestored.pixels) === 0 && graphic.getDynamicAtlasImageCount() === ICON_COUNT && afterRestored.drawCallCount === 1, "되살린 뒤에도 화면이 같고 다시 모은다 " + readMaximumDifference(beforeLost.pixels, afterRestored.pixels));
	check(graphic.getWebGL2RenderingContext().getError() === 0, "GL 오류가 없다");
	return { resultList: resultList, noteList: noteList };
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--js-flags=--expose-gc"] });
try {
	const page = await browser.newPage();
	const errorList = [];
	page.on("pageerror", (error) => errorList.push(String(error)));
	page.on("console", (message) => {
		if (message.type() === "error") {
			errorList.push(message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	const { resultList, noteList } = await page.evaluate(runPageTest);
	noteList.forEach((note) => console.log(note));
	resultList.filter((result) => !result.isPassed).forEach((result) => console.log("실패:", result.message));
	for (const result of resultList) {
		check(result.isPassed, result.message);
	}
	const unexpectedErrorList = errorList.filter((message) => !message.includes("404"));
	check(unexpectedErrorList.length === 0, "페이지 오류 없음 " + unexpectedErrorList.join(" / "));
}
finally {
	await browser.close();
	server.close();
}
finish("dynamicatlaschrome");
