//==============================================================================
// 그림 풀림 묻기와 기다리기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/resource/imageassetreadychrome.test.mjs)
// - 진짜 브라우저의 그림 요소로 ImageAsset.isImageReady, waitForImageReady, addImageReadyHandler 를 본다.
//   읽는 중에는 거짓이고, 다 읽으면 기다린 것이 브라우저가 풀 수 있는 그림 요소(decode 가 풀림)로 끝나는지.
//   받기 실패, 풀기 실패, 읽기 전, AssetLoader 가 넣은 그림을 받기 전에 기다린 것.
// - 헤드리스 크롬(창을 띄우지 않는다, 소리 끔)에서 돌린다. puppeteer-core 나 크롬이 없으면 실패한다.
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html", ".png": "image/png" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>imageassetready</title><link rel=\"icon\" href=\"data:,\">");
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
let result = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => {
		console.log("페이지 오류: " + error.message);
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ImageAsset, AssetLoader } = await import("/import.js");
		const output = {};
		const imagePath = "/examples/assets/spritesheet.png";

		// 읽기 전.
		const emptyImageAsset = new ImageAsset();
		output.emptyReady = emptyImageAsset.isImageReady();
		const emptyHandlerList = [];
		emptyImageAsset.addImageReadyHandler((image) => {
			emptyHandlerList.push(image);
		});
		output.emptyHandlerList = emptyHandlerList.map((image) => image === null ? "null" : "image");
		output.emptyRejected = await emptyImageAsset.waitForImageReady().then(() => false, () => true);

		// 읽는 중과 다 읽은 뒤.
		const imageAsset = new ImageAsset();
		const loadPromise = imageAsset.load(imagePath);
		output.loadingReady = imageAsset.isImageReady();
		const handlerList = [];
		imageAsset.addImageReadyHandler((image) => {
			handlerList.push(image);
		});
		output.handlerCountWhileLoading = handlerList.length;
		const waitPromise = imageAsset.waitForImageReady();
		await loadPromise;
		const waitedImage = await waitPromise;
		output.loadedReady = imageAsset.isImageReady();
		output.isSameImage = waitedImage === imageAsset.getImage();
		output.handlerIsSameImage = handlerList.length === 1 && handlerList[0] === imageAsset.getImage();
		output.imageComplete = waitedImage.complete;
		output.naturalSize = [waitedImage.naturalWidth, waitedImage.naturalHeight];
		const imageSize = imageAsset.getImageSize();
		output.imageSize = [imageSize.x, imageSize.y];
		output.decodeResolved = await waitedImage.decode().then(() => true, () => false);
		const readyHandlerList = [];
		imageAsset.addImageReadyHandler((image) => {
			readyHandlerList.push(image);
		});
		output.readyHandlerImmediate = readyHandlerList.length === 1 && readyHandlerList[0] === waitedImage;

		// 받기 실패와 풀기 실패.
		const missingImageAsset = new ImageAsset();
		const missingLoadPromise = missingImageAsset.load("/examples/assets/missing-image.png");
		const missingWaitPromise = missingImageAsset.waitForImageReady();
		const missingLoadError = await missingLoadPromise.then(() => null, (error) => error);
		const missingWaitError = await missingWaitPromise.then(() => null, (error) => error);
		output.missingSameError = missingLoadError !== null && missingWaitError === missingLoadError;
		output.missingReady = missingImageAsset.isImageReady();
		const brokenImageAsset = new ImageAsset();
		const brokenLoadPromise = brokenImageAsset.loadFromBytes("broken.png", new Uint8Array([1, 2, 3, 4]));
		const brokenHandlerList = [];
		brokenImageAsset.addImageReadyHandler((image) => {
			brokenHandlerList.push(image);
		});
		await brokenLoadPromise.catch(() => {
		});
		output.brokenHandlerList = brokenHandlerList.map((image) => image === null ? "null" : "image");
		output.brokenRejected = await brokenImageAsset.waitForImageReady().then(() => false, () => true);

		// AssetLoader 가 넣은 그림은 받기 전에 기다려도 그 받기를 기다린다.
		const assetLoader = new AssetLoader();
		const loaderImageAsset = assetLoader.addImage(imagePath);
		const loaderWaitPromise = loaderImageAsset.waitForImageReady();
		output.loaderReadyBeforeLoad = loaderImageAsset.isImageReady();
		await assetLoader.load();
		const loaderImage = await loaderWaitPromise;
		output.loaderWidth = loaderImage.naturalWidth;
		output.loaderReady = loaderImageAsset.isImageReady();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

checkEqual(result.emptyReady, false, "읽기 전에는 거짓");
checkEqual(result.emptyHandlerList.join(","), "null", "읽기 전에 넣은 함수는 그 자리에서 null");
checkEqual(result.emptyRejected, true, "읽기 전에 기다리면 거부");
checkEqual(result.loadingReady, false, "읽는 중에는 거짓");
checkEqual(result.handlerCountWhileLoading, 0, "읽는 중에 넣은 함수는 아직 불리지 않음");
checkEqual(result.loadedReady, true, "다 읽으면 참");
checkEqual(result.isSameImage, true, "기다림은 getImage 의 그림 요소로 풀림");
checkEqual(result.handlerIsSameImage, true, "함수는 한 번, 그림 요소로 불림");
checkEqual(result.imageComplete, true, "풀린 그림 요소는 complete");
check(result.naturalSize[0] > 0 && result.naturalSize[1] > 0, "풀린 그림 요소의 크기");
checkEqual(result.imageSize.join(","), result.naturalSize.join(","), "getImageSize 가 풀린 크기");
checkEqual(result.decodeResolved, true, "브라우저 decode 도 풀림");
checkEqual(result.readyHandlerImmediate, true, "풀린 뒤 넣은 함수는 그 자리에서 불림");
checkEqual(result.missingSameError, true, "받기 실패는 같은 까닭으로 거부");
checkEqual(result.missingReady, false, "받기 실패면 거짓");
checkEqual(result.brokenHandlerList.join(","), "null", "풀기 실패면 함수는 null");
checkEqual(result.brokenRejected, true, "풀기 실패 뒤 기다리면 거부");
checkEqual(result.loaderReadyBeforeLoad, false, "AssetLoader 가 받기 전에는 거짓");
check(result.loaderWidth > 0, "AssetLoader 가 받기 전에 기다린 것이 받은 그림으로 풀림");
checkEqual(result.loaderReady, true, "AssetLoader 가 받으면 참");
finish("imageassetready (크롬)");
