//==============================================================================
// 씬 에디터(tools/sceneviewer) 크롬 시험의 바탕. (sceneviewerchrome 과 sceneeditorchrome 이 같이 쓴다)
// - 묶은 sceneviewer.html 을 저장소를 내주는 http 서버로 띄우고, 놓기와 내려받기와 화면 읽기를 준다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check } from "../testcheck.mjs";
import { gotoPage, launchBrowser, readIsSoftwareRenderer } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json" };
const WAIT_MILLISECONDS = 600000; // GPU 가 없는 기계는 한 걸음이 몇 분일 수 있다.
export const FOX_PATH = "examples/ancientmountain/assets/fox.glb";
export const FOX_ADDRESS = "../../" + FOX_PATH;

//==============================================================================
// 서버와 크롬 띄우기.
//==============================================================================
/**
 * @param { Record<string, Uint8Array> } [virtualFileTable] - 저장소에 없는 파일. (주소의 경로 → 바이트)
 * @returns { Promise<{ openViewer: Function, readErrors: Function, close: Function }> } 시험이 쓸 것.
 */
export async function startViewer(virtualFileTable = {}) {
	const server = http.createServer((request, response) => {
		const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
		if (virtualFileTable[requestPath] !== undefined) {
			response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(requestPath)] ?? "application/octet-stream" });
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
	const chromePathList = [
		...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		"C:/Program Files/Google/Chrome/Application/chrome.exe",
		"/usr/bin/google-chrome",
	];
	const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
	check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
	const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"], protocolTimeout: 1800000 }); // GPU 가 없는 기계는 한 걸음이 기본 제한(3 분)을 크게 넘을 수 있다.
	const pageErrorList = [];

	//==============================================================================
	// 도구 열기.
	//==============================================================================
	async function openViewer(query, options = {}) {
		const page = await browser.newPage();
		page.setDefaultTimeout(WAIT_MILLISECONDS);
		await page.setViewport({ width: 1280, height: 800, ...(options.viewport ?? {}) });
		if (process.env.VANILLA_CHROME_SLOWDOWN !== undefined) { // 느린 기계를 흉내 낸다. (VANILLA_CHROME_SOFTWARE_GL=1 과 함께, 4 면 네 배 느리게)
			await page.emulateCPUThrottling(Number(process.env.VANILLA_CHROME_SLOWDOWN));
		}
		page.on("console", (message) => {
			if (message.type() === "error" && options.isErrorExpected !== true && !message.text().startsWith("Failed to load resource")) {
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

	return {
		openViewer: openViewer,
		isSoftwareRenderer: await readIsSoftwareRenderer(browser),
		readErrors: () => pageErrorList.join("\n"),
		close: async () => {
			await browser.close();
			server.close();
		},
	};
}

//==============================================================================
// 상태줄에 글이 뜰 때까지. (다 읽은 뒤의 "Ready" 와 "준비됨")
//==============================================================================
export async function waitForStatus(page, text) {
	await page.waitForFunction((expectedText) => {
		const element = document.querySelector(".statusText");
		return element !== null && element.textContent.startsWith(expectedText);
	}, { timeout: WAIT_MILLISECONDS }, text);
	await settle(page);
}

//==============================================================================
// 다 읽고 다 옮긴 뒤 화면과 칸이 두 번 그려질 때까지.
//==============================================================================
export async function settle(page) {
	await page.waitForFunction(() => window.sceneViewer.getDocument().getScene() !== null && !window.sceneViewer.getDocument().isFrozen(), { timeout: WAIT_MILLISECONDS });
	await page.evaluate(async () => {
		await window.sceneViewer.getDocument().waitUntilIdle();
		for (let count = 0; count < 3 || window.sceneViewer.getViewport().getCamera().isMoving(); ++count) { // 맞춰 보기가 멈출 때까지.
			await new Promise((resolve) => requestAnimationFrame(resolve));
		}
	});
}

//==============================================================================
// 문서가 그렇게 될 때까지. (함수는 문서를 받아 참, 거짓)
//==============================================================================
export async function waitForData(page, predicate, ...valueList) {
	await page.waitForFunction((source, values) => new Function("return " + source)()(window.sceneViewer.getDocument().getData(), ...values), { timeout: WAIT_MILLISECONDS }, predicate.toString(), valueList);
	await settle(page);
}

export function readData(page) {
	return page.evaluate(() => window.sceneViewer.getDocument().getData());
}

export async function execute(page, commandId, value) {
	await page.evaluate((id, commandValue) => {
		window.sceneViewer.executeCommand(id, commandValue);
	}, commandId, value);
	await settle(page);
}

//==============================================================================
// 파일을 끌어다 놓기. ([이름, 저장소의 경로나 글이나 바이트], 자리는 화면의 비율)
//==============================================================================
export async function dropFiles(page, fileList, ratio = [0.5, 0.5]) {
	await page.evaluate(async (list, [ratioX, ratioY]) => {
		const dataTransfer = new DataTransfer();
		for (const [name, source] of list) {
			const content = source.path !== undefined ? await (await fetch("/" + source.path)).arrayBuffer() : (source.text !== undefined ? source.text : new Uint8Array(source.bytes));
			dataTransfer.items.add(new File([content], name));
		}
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		window.dispatchEvent(new DragEvent("drop", { dataTransfer: dataTransfer, clientX: rect.left + rect.width * ratioX, clientY: rect.top + rect.height * ratioY, bubbles: true, cancelable: true }));
	}, fileList, ratio);
}

//==============================================================================
// 내려받은 씬 글.
//==============================================================================
export function downloadSceneText(page) {
	return page.evaluate(async () => {
		window.sceneViewer.executeCommand("downloadScene");
		const download = window.downloadList[window.downloadList.length - 1];
		return { name: download.name, text: await download.blob.text() };
	});
}

//==============================================================================
// 씬의 화면. (격자와 손잡이는 빼고)
//==============================================================================
export async function readCanvas(page) {
	await settle(page);
	return page.evaluate(() => {
		window.sceneViewer.getViewport().drawClean();
		return document.querySelector(".viewportCanvas").toDataURL("image/png");
	});
}

//==============================================================================
// 숫자 칸에 적기. (칸의 이름으로 찾아 눌러 적고 Enter)
//==============================================================================
export async function typeNumber(page, label, text) {
	const input = await page.waitForSelector(`.inspectorPanel .numberInput[aria-label="${label}"]`, { timeout: WAIT_MILLISECONDS });
	await input.evaluate((element) => element.scrollIntoView({ block: "center" }));
	const box = await (await input.evaluateHandle((element) => element.parentElement)).boundingBox();
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await page.keyboard.type(text);
	await page.keyboard.press("Enter");
	await settle(page);
}

//==============================================================================
// 하이어라키의 줄 누르기.
//==============================================================================
export async function readTreeRow(page, name) {
	return page.evaluate((rowName) => {
		const row = Array.from(document.querySelectorAll(".treeRow")).find((element) => element.querySelector(".treeName")?.textContent === rowName);
		const rect = row.getBoundingClientRect();
		return { x: rect.left + 90, y: rect.top + rect.height / 2, text: row.textContent };
	}, name);
}

export async function clickTreeRow(page, name) {
	const row = await readTreeRow(page, name);
	await page.mouse.click(row.x, row.y);
	await settle(page);
}

//==============================================================================
// 물체와 고른 것 읽기.
//==============================================================================
export async function readObject(page, name) {
	return (await readData(page)).objects.find((object) => object.name === name);
}

export function readSelection(page) {
	return page.evaluate(() => window.sceneViewer.getDocument().getSelection());
}

//==============================================================================
// 월드의 점이 보이는 창의 점.
//==============================================================================
export function projectPoint(page, point) {
	return page.evaluate(([x, y, z]) => {
		const viewport = window.sceneViewer.getViewport();
		const { viewProjection, width, height } = viewport.getFrame();
		const rect = viewport.getElement().getBoundingClientRect();
		const read = (row) => viewProjection[row] * x + viewProjection[row + 4] * y + viewProjection[row + 8] * z + viewProjection[row + 12];
		return [rect.left + (read(0) / read(3) + 1) * 0.5 * width, rect.top + (1 - read(1) / read(3)) * 0.5 * height];
	}, point);
}

//==============================================================================
// 끌기. (끄는 동안 화면이 따라 그려지게 마디마다 옮긴다)
//==============================================================================
export async function drag(page, from, to, { key = null, release = true } = {}) {
	await page.mouse.move(...from);
	await settle(page);
	if (key !== null) {
		await page.keyboard.down(key);
	}
	await page.mouse.down();
	await page.mouse.move((from[0] * 4 + to[0]) / 5, (from[1] * 4 + to[1]) / 5, { steps: 4 });
	await page.mouse.move(...to, { steps: 10 });
	await settle(page);
	if (release) {
		await page.mouse.up();
	}
	if (key !== null) {
		await page.keyboard.up(key);
	}
	await settle(page);
}

//==============================================================================
// 이름이 적힌 애셋 카드의 자리.
//==============================================================================
export function readCard(page, text) {
	return page.evaluate((cardText) => {
		const card = Array.from(document.querySelectorAll(".assetCard")).find((element) => element.textContent === cardText);
		card.scrollIntoView({ block: "nearest" }); // 창이 좁으면 카드가 다음 줄로 내려간다.
		const rect = card.getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + 30];
	}, text);
}

//==============================================================================
// 자판 누르기. (마지막 것 앞은 누른 채로)
//==============================================================================
export async function pressKeys(page, ...keyList) {
	const modifierList = keyList.slice(0, -1);
	for (const key of modifierList) {
		await page.keyboard.down(key);
	}
	await page.keyboard.press(keyList[keyList.length - 1]);
	for (const key of modifierList.reverse()) {
		await page.keyboard.up(key);
	}
	await settle(page);
}
