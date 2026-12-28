//==============================================================================
// 씬 뷰어 도구(tools/sceneviewer)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/sceneviewerchrome.test.mjs)
// - 묶은 sceneviewer.html 을 띄운다. (소스를 고쳤으면 node tools/sceneviewer/build.mjs 로 먼저 묶는다)
// - 1. 고정 화면(capture=1): 기본 씬 셋에 모델을 넣어 window.__sceneReady 가 서고, 두 번 연 화면이 바이트까지 같다. 읽지 못하면 __sceneError 가 서고 __sceneReady 는 거짓이다.
// - 2. 끌어다 놓기: 모델, 씬과 딸린 모델과 텍스처, .hdr 환경 그림.
// - 3. 손으로 돌리고 옮기고 다가간 카메라와 고친 값이 내려받은 씬 파일에 담기고, 그 파일을 다시 열면 같은 화면이다.
// - 4. FBX: 모델과 바깥 텍스처를 함께 놓고, 조명과 카메라를 고쳐 내려받아 다시 열면 같은 화면이다. 텍스처가 없으면 무엇이 없는지 상태줄에 알린다. 주소로 연 FBX 는 그 주소 옆에서 텍스처를 찾는다.
// - 5. 한국어와 영어.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";
import { createPatternPng, createTestFbx } from "./fbxfixture.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".json": "application/json", ".html": "text/html" };

//==============================================================================
// 저장소를 잠깐 내주는 http 서버.
//==============================================================================
const fbxBytes = createTestFbx();
const patternBytes = createPatternPng();
const virtualFileTable = { "/virtual/box.fbx": fbxBytes, "/virtual/textures/pattern.png": patternBytes };
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (virtualFileTable[requestPath] !== undefined) {
		response.writeHead(200, { "Content-Type": "application/octet-stream" });
		response.end(virtualFileTable[requestPath]);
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
const viewerAddress = "http://127.0.0.1:" + server.address().port + "/tools/sceneviewer/sceneviewer.html";
const FOX_ADDRESS = "../../examples/ancientmountain/assets/fox.glb";

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
const pageErrorList = [];

//==============================================================================
// 뷰어 열기.
//==============================================================================
async function openViewer(query, isErrorExpected = false) {
	const page = await browser.newPage();
	await page.setViewport({ width: 1100, height: 700 });
	page.on("console", (message) => {
		if (message.type() === "error" && !isErrorExpected && !message.text().startsWith("Failed to load resource")) {
			pageErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	// 내려받기는 파일로 쓰지 않고 내용을 쥔다.
	await page.evaluateOnNewDocument(() => {
		window.downloadList = [];
		const createObjectURL = URL.createObjectURL.bind(URL);
		let lastBlob = null;
		URL.createObjectURL = (blob) => {
			lastBlob = blob;
			return createObjectURL(blob);
		};
		HTMLAnchorElement.prototype.click = function () {
			window.downloadList.push({ name: this.download, blob: lastBlob });
		};
	});
	await gotoPage(page, viewerAddress + query);
	return page;
}

//==============================================================================
// 상태줄에 글이 뜰 때까지.
//==============================================================================
function waitForStatus(page, text) {
	return page.waitForFunction((expectedText) => document.body.innerText.includes(expectedText), { timeout: 60000 }, text);
}

//==============================================================================
// 파일을 끌어다 놓기. ([이름, 저장소의 경로나 글이나 바이트])
//==============================================================================
async function dropFiles(page, fileList) {
	await page.evaluate(async (list) => {
		const dataTransfer = new DataTransfer();
		for (const [name, source] of list) {
			const content = source.path !== undefined ? await (await fetch("/" + source.path)).arrayBuffer() : (source.text !== undefined ? source.text : new Uint8Array(source.bytes));
			dataTransfer.items.add(new File([content], name));
		}
		window.dispatchEvent(new DragEvent("drop", { dataTransfer: dataTransfer, bubbles: true, cancelable: true }));
	}, fileList);
}

//==============================================================================
// 내려받은 씬 글.
//==============================================================================
function downloadSceneText(page) {
	return page.evaluate(async () => {
		window.sceneViewer.executeCommand("downloadScene");
		const download = window.downloadList[window.downloadList.length - 1];
		return { name: download.name, text: await download.blob.text() };
	});
}

try {
	//==============================================================================
	// 1. 고정 화면.
	//==============================================================================
	for (const sceneName of ["studio", "toon", "realistic"]) {
		const imageList = [];
		for (let index = 0; index < 2; ++index) {
			const page = await openViewer(`?scene=${sceneName}&model=${FOX_ADDRESS}&clip=Walk&time=0.4&capture=1`);
			await page.waitForFunction("window.__sceneReady === true", { timeout: 60000 });
			imageList.push(await page.evaluate(() => document.querySelector("canvas").toDataURL("image/png")));
			const elementCount = await page.evaluate(() => document.querySelectorAll("input, select").length);
			checkEqual(elementCount, 0, "고정 화면에는 조작 칸이 없다");
			await page.close();
		}
		check(imageList[0].length > 20000, `${sceneName} 의 고정 화면이 비었다`);
		check(imageList[0] === imageList[1], `${sceneName} 의 두 번 연 화면이 바이트까지 같다`);
	}
	const scenePage = await openViewer(`?scene=scenes/toon.scene3d.json&model=${FOX_ADDRESS}&capture=1`);
	await scenePage.waitForFunction("window.__sceneReady === true", { timeout: 60000 });
	await scenePage.close();
	const errorPage = await openViewer("?scene=nothing.scene3d.json&capture=1", true);
	await errorPage.waitForFunction("window.__sceneError !== undefined", { timeout: 60000 });
	const errorState = await errorPage.evaluate(() => [window.__sceneError, window.__sceneReady]);
	check(errorState[0].includes("nothing.scene3d.json") && errorState[1] === false, "없는 씬: " + errorState.join(", "));
	await errorPage.close();

	//==============================================================================
	// 2. 끌어다 놓기.
	//==============================================================================
	const page = await openViewer("?scene=studio&lang=en");
	await waitForStatus(page, "Ready");
	check((await page.evaluate(() => document.body.innerText)).includes("empty slot"), "처음에는 빈 자리");
	await dropFiles(page, [["my fox.glb", { path: "examples/ancientmountain/assets/fox.glb" }]]);
	await waitForStatus(page, "model (my fox.glb)");
	const droppedScene = {
		kind: "scene3d", version: 1, name: "dropped", cameras: [{ name: "main", eyePosition: [2, 2, 4], targetPosition: [0, 0.5, 0] }], keep: { me: true },
		materials: [{ name: "pattern", type: "unlit", baseColorTexture: "textures/pattern.png" }],
		objects: [{ name: "panel", mesh: { type: "box" }, material: "pattern" }, { name: "character", isSlot: true, fit: { size: 1 }, model: "models/animal.glb" }],
	};
	await dropFiles(page, [["dropped.scene3d.json", { text: JSON.stringify(droppedScene) }], ["pattern.png", { path: "examples/assets/spritesheet.png" }], ["animal.glb", { path: "examples/ancientmountain/assets/fox.glb" }]]);
	await waitForStatus(page, "character (models/animal.glb)");
	const hdrHeader = Array.from(new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n"));
	await dropFiles(page, [["light.hdr", { bytes: [...hdrHeader, ...Array.from({ length: 8 }, () => [128, 100, 80, 129]).flat()] }]]);
	await waitForStatus(page, "light.hdr");

	//==============================================================================
	// 3. 고쳐서 내려받기.
	//==============================================================================
	const canvasBox = await page.evaluate(() => {
		const rect = document.querySelector("canvas").getBoundingClientRect();
		return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
	});
	const startCamera = JSON.parse((await downloadSceneText(page)).text).cameras[0];
	await page.mouse.move(canvasBox.x, canvasBox.y);
	await page.mouse.down();
	await page.mouse.move(canvasBox.x + 60, canvasBox.y + 20, { steps: 6 });
	await page.mouse.up();
	const rotatedCamera = JSON.parse((await downloadSceneText(page)).text).cameras[0];
	await page.mouse.wheel({ deltaY: -200 });
	const zoomedCamera = JSON.parse((await downloadSceneText(page)).text).cameras[0];
	await page.mouse.down({ button: "right" });
	await page.mouse.move(canvasBox.x + 100, canvasBox.y + 40, { steps: 4 });
	await page.mouse.up({ button: "right" });
	const pannedCamera = JSON.parse((await downloadSceneText(page)).text).cameras[0];
	const readDistance = (camera) => Math.hypot(...camera.eyePosition.map((value, axis) => value - camera.targetPosition[axis]));
	const readAzimuth = (camera) => Math.atan2(camera.eyePosition[0] - camera.targetPosition[0], camera.eyePosition[2] - camera.targetPosition[2]);
	check(Math.abs(readAzimuth(rotatedCamera) - readAzimuth(startCamera) + 60 * 0.008) < 0.001, `끈 만큼 돈다: ${readAzimuth(startCamera)} → ${readAzimuth(rotatedCamera)}`);
	check(Math.abs(readDistance(rotatedCamera) - readDistance(startCamera)) < 1e-6, "돌려도 거리는 그대로");
	check(Math.abs(readDistance(zoomedCamera) / readDistance(rotatedCamera) - Math.exp(-200 * 0.0012)) < 0.001, "휠로 다가간다");
	check(Math.hypot(...pannedCamera.targetPosition.map((value, axis) => value - zoomedCamera.targetPosition[axis])) > 0.05 && Math.abs(readDistance(pannedCamera) - readDistance(zoomedCamera)) < 1e-6, "오른쪽 끌기로 옮긴다");
	await page.evaluate(() => {
		// 시야각 막대를 끌고 재생을 멈춘다.
		const rowList = Array.from(document.querySelectorAll("span")).filter((element) => element.textContent === "Field of view (deg)");
		const sliderElement = rowList[0].parentElement.querySelector("input[type=range]");
		sliderElement.value = "40";
		sliderElement.dispatchEvent(new Event("input", { bubbles: true }));
	});
	const saved = await downloadSceneText(page);
	const savedData = JSON.parse(saved.text);
	checkEqual(saved.name, "dropped.scene3d.json", "내려받는 이름");
	checkEqual(savedData.cameras[0].fieldOfView, 0.69813, "막대로 고친 시야각");
	checkEqual(savedData.environment.file, "light.hdr", "끌어다 놓은 환경 그림");
	checkEqual(JSON.stringify(savedData.keep), `{"me":true}`, "모르는 칸");
	// 크롬은 그림을 한가할 때 뽑아서 화면 그리기가 바쁘면 몇 초 뒤에 준다. (GPU 가 없는 기계) 새로 내려받은 것이 생길 때까지 기다린다.
	const downloadCount = await page.evaluate(() => window.downloadList.length);
	await page.evaluate(() => window.sceneViewer.executeCommand("downloadImage"));
	await page.waitForFunction((count) => window.downloadList.length > count, { timeout: 60000 }, downloadCount);
	const imageBytes = await page.evaluate(() => {
		const download = window.downloadList[window.downloadList.length - 1];
		return { name: download.name, size: download.blob.size, type: download.blob.type };
	});
	check(imageBytes.name === "dropped.png" && imageBytes.type === "image/png" && imageBytes.size > 3000, "그림으로 내려받기: " + JSON.stringify(imageBytes));
	const readCanvas = (target) => target.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelector("canvas").toDataURL("image/png"))))));
	const editedImage = await readCanvas(page);
	// 내려받은 씬을 같은 파일들과 다시 연다.
	await dropFiles(page, [["again.scene3d.json", { text: saved.text }]]);
	await page.waitForFunction(() => document.body.innerText.includes("again"), { timeout: 60000 });
	await new Promise((resolve) => setTimeout(resolve, 500));
	check((await downloadSceneText(page)).text === saved.text, "다시 연 씬의 글이 바이트까지 같다");
	check(await readCanvas(page) === editedImage, "다시 연 화면이 바이트까지 같다");

	//==============================================================================
	// 4. FBX.
	//==============================================================================
	const fbxPage = await openViewer("?scene=studio&lang=en");
	await waitForStatus(fbxPage, "Ready");
	await dropFiles(fbxPage, [["box.fbx", { bytes: Array.from(fbxBytes) }]]);
	await waitForStatus(fbxPage, "Ready with warnings");
	check((await fbxPage.evaluate(() => document.body.innerText)).includes(`"pattern.png"`), "없는 텍스처의 이름이 상태줄에 뜬다");
	const untexturedImage = await readCanvas(fbxPage);
	await dropFiles(fbxPage, [["box.fbx", { bytes: Array.from(fbxBytes) }], ["pattern.png", { bytes: Array.from(patternBytes) }]]);
	await fbxPage.waitForFunction(() => !document.body.innerText.includes("Ready with warnings") && document.body.innerText.includes("Ready"), { timeout: 60000 });
	check(await readCanvas(fbxPage) !== untexturedImage, "함께 놓은 텍스처가 그려진다");
	const fbxStartData = JSON.parse((await downloadSceneText(fbxPage)).text);
	await fbxPage.evaluate(() => {
		// 재생을 멈추고 시야각과 해의 막대를 끈다.
		Array.from(document.querySelectorAll("span")).find((element) => element.textContent === "Play").parentElement.querySelector("input[type=checkbox]").click();
		for (const [label, value] of [["Field of view (deg)", "40"], ["Elevation (deg)", "20"]]) {
			const sliderElement = Array.from(document.querySelectorAll("span")).find((element) => element.textContent === label).parentElement.querySelector("input[type=range]");
			sliderElement.value = value;
			sliderElement.dispatchEvent(new Event("input", { bubbles: true }));
		}
	});
	await new Promise((resolve) => setTimeout(resolve, 500));
	const fbxEditedData = JSON.parse((await downloadSceneText(fbxPage)).text);
	check(fbxEditedData.cameras[0].fieldOfView !== fbxStartData.cameras[0].fieldOfView && JSON.stringify(fbxEditedData.light) !== JSON.stringify(fbxStartData.light), "고친 카메라와 조명이 담긴다");
	const fbxImage = await readCanvas(fbxPage);
	const fbxSaved = await downloadSceneText(fbxPage);
	checkEqual(JSON.parse(fbxSaved.text).objects.find((object) => object.isSlot).model, "box.fbx", "내려받은 씬의 모델");
	await fbxPage.close();
	const againPage = await openViewer("?scene=toon&lang=en");
	await waitForStatus(againPage, "Ready");
	await dropFiles(againPage, [["again.scene3d.json", { text: fbxSaved.text }], ["box.fbx", { bytes: Array.from(fbxBytes) }], ["pattern.png", { bytes: Array.from(patternBytes) }]]);
	await againPage.waitForFunction(() => document.body.innerText.includes("again") && document.body.innerText.includes("Ready"), { timeout: 60000 });
	check((await downloadSceneText(againPage)).text === fbxSaved.text, "다시 연 FBX 씬의 글이 바이트까지 같다");
	check(await readCanvas(againPage) === fbxImage, "다시 연 FBX 씬의 화면이 바이트까지 같다");
	await againPage.close();
	const addressPage = await openViewer("?scene=studio&model=/virtual/box.fbx&clip=Swing&time=0.5&lang=en");
	await waitForStatus(addressPage, "Ready");
	check(!(await addressPage.evaluate(() => document.body.innerText)).includes("Ready with warnings"), "주소로 연 FBX 의 텍스처를 그 옆에서 찾는다");
	await addressPage.close();

	//==============================================================================
	// 5. 언어.
	//==============================================================================
	await page.evaluate(() => window.sceneViewer.executeCommand("language.ko"));
	await waitForStatus(page, "씬 파일 내려받기");
	check((await page.evaluate(() => document.documentElement.lang)) === "ko", "한국어로 바꾼다");
	await page.close();
	checkEqual(pageErrorList.join("\n"), "", "페이지 오류");
}
finally {
	await browser.close();
	server.close();
}

finish("씬 뷰어");
